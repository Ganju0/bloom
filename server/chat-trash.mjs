import { randomUUID } from 'node:crypto';

// The transcript graph stays in place. Reads and edits only see active chats.
// Each trip to Trash gets a new token so a stale client cannot restore or
// permanently remove a subsequently restored and re-archived conversation.
export const chatTrashSchema = `
CREATE TABLE IF NOT EXISTS chat_trash(
  chat TEXT PRIMARY KEY REFERENCES chats ON DELETE CASCADE, token TEXT NOT NULL UNIQUE, at INTEGER NOT NULL
);
`;

export function chatTrash({one,all,run,transaction,ensure,live,newChat,personas,desktopAppearance,memory,media,prompts}) {
  function list() {
    return all(`SELECT c.id,c.room,c.title,t.at,t.token FROM chat_trash t JOIN chats c ON c.id=t.chat
      WHERE c.room NOT IN (SELECT room FROM room_trash) ORDER BY t.at DESC,t.rowid DESC`);
  }

  function idle(id) {
    ensure(!live.has(id) && !one("SELECT 1 FROM comfy_jobs WHERE chat=? AND status IN ('awaiting_approval','queued','running')",id),
      'Finish or stop this chat’s pending jobs first.');
  }

  function archive(chat, input) {
    return transaction(() => {
      idle(chat.id);
      ensure((input.expectedUpdated===undefined || input.expectedUpdated===chat.updated) &&
        (input.expectedLeaf===undefined || input.expectedLeaf===chat.leaf),
        'This chat changed. Review it before moving it to Trash.');
      run('INSERT INTO chat_trash VALUES(?,?,?)',chat.id,randomUUID(),Date.now());
      run('UPDATE memories SET source_available=0 WHERE source_chat=?',chat.id);
      // Never revive an old one-shot grant or silently reconnect a chat app.
      run('DELETE FROM app_grants WHERE chat=?',chat.id);
      run('DELETE FROM file_grants WHERE chat=?',chat.id);
      run('UPDATE vault_apps SET chat_id=NULL WHERE chat_id=?',chat.id);
      run('UPDATE vault_app_availability SET chat_id=NULL WHERE chat_id=?',chat.id);
      const next=one(`SELECT id FROM chats WHERE room=? AND id NOT IN (SELECT chat FROM chat_trash)
        ORDER BY updated DESC,rowid DESC LIMIT 1`,chat.room);
      const dest=next ? {room:chat.room, chat:next.id} : newChat(chat.room);
      return {...dest,deleted:chat.id};
    });
  }

  function purge(chat) {
    memory.onChatDeleted(chat.id);
    media.onChatDeleted(chat.id);
    desktopAppearance.onChatDeleted(chat.id);
    run('DELETE FROM reply_recovery WHERE chat=?', chat.id);
    run('DELETE FROM pending_replies WHERE job IN (SELECT id FROM jobs WHERE chat=?)', chat.id);
    run('DELETE FROM continuation_forks WHERE job IN (SELECT id FROM jobs WHERE chat=?)', chat.id);
    run('DELETE FROM summary_previews WHERE leaf IN (SELECT id FROM turns WHERE chat=?)', chat.id);
    run('DELETE FROM restored_runs WHERE chat=?', chat.id);
    run('DELETE FROM tree_backups WHERE chat=?', chat.id);
    run('DELETE FROM turn_context WHERE turn IN (SELECT id FROM turns WHERE chat=?)', chat.id);
    run('DELETE FROM context_versions WHERE chat=?', chat.id);
    run('DELETE FROM message_revisions WHERE chat=?', chat.id);
    run('DELETE FROM branch_labels WHERE turn IN (SELECT id FROM turns WHERE chat=?)', chat.id);
    run('DELETE FROM games WHERE turn IN (SELECT id FROM turns WHERE chat=?)', chat.id);
    run('DELETE FROM pictures WHERE turn IN (SELECT id FROM turns WHERE chat=?)', chat.id);
    run('UPDATE jobs SET chat=NULL, target=NULL WHERE chat=?', chat.id);
    run('UPDATE vault_apps SET chat_id=NULL WHERE chat_id=?', chat.id);
    run('UPDATE vault_app_availability SET chat_id=NULL WHERE chat_id=?', chat.id);
    run('UPDATE chats SET leaf=NULL WHERE id=?', chat.id);
    run('UPDATE turns SET parent=NULL WHERE chat=?', chat.id);
    run('DELETE FROM turns WHERE chat=?', chat.id);
    run('DELETE FROM instructions WHERE chat=?', chat.id);
    run('DELETE FROM persona_details WHERE chat=?', chat.id);
    run('DELETE FROM chats WHERE id=?', chat.id);
    personas.prune();
  }

  function decide({room,id,token}, permanent) {
    const removed=transaction(() => {
      ensure(typeof room==='string' && typeof id==='string' && typeof token==='string' &&
        one(`SELECT 1 FROM chat_trash t JOIN chats c ON t.chat=c.id WHERE t.chat=? AND t.token=?
          AND c.room=? AND c.room NOT IN (SELECT room FROM room_trash)`,id,token,room),
        'Trash changed. Reopen Trash.');
      idle(id);
      if (!permanent) {
        run('DELETE FROM chat_trash WHERE chat=?',id);
        // Invalidate pre-archive confirmations on other devices.
        run('UPDATE chats SET updated=max(updated+1,?) WHERE id=?',Date.now(),id);
        run('UPDATE memories SET source_available=1 WHERE source_chat=?',id);
        return [];
      }
      const turns=all('SELECT id FROM turns WHERE chat=?',id);
      purge({id});
      return turns;
    });
    for(const turn of removed) prompts.forget(turn.id);
    return permanent ? {purged:id} : {restored:id,chat:id,room};
  }

  return {list,archive,decide};
}
