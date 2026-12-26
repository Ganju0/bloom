// @ts-check
import { ensure } from './validation.mjs';
import { BUILTIN_APP_IDS } from './app-tools.mjs';

export function createMemoryTool({ transaction, installedApps, memory }) {
  return function executeMemory({ fn, args }, { chat, notices, liveProfile }) {
    let payload, entryLog;
    let stateChanged = false;
    if (fn === 'memory_search') {
      const query = typeof args.query === 'string' ? args.query : '';
      const matches = memory.search(chat.room, query, {
        limit: args.limit,
        requireEnabled: true,
      });
      payload = {
        count: matches.length,
        memories: matches.map((m) => ({
          id: m.id,
          content: m.content,
          source: m.sourceAvailable
            ? m.sourceTitle || 'Added manually'
            : 'Original chat deleted',
          updatedAt: m.updatedAt,
        })),
      };
      entryLog = {
        tool: fn,
        query,
        status: 'ok',
        results: matches.map((m) => ({
          id: m.id,
          content: m.content,
          sourceTitle: m.sourceTitle,
          sourceAvailable: m.sourceAvailable,
        })),
        at: Date.now(),
      };
    } else if (fn === 'memory_save') {
      const saved = transaction(() => {
        ensure(!installedApps.isPaused(BUILTIN_APP_IDS.memory), 'Character Memory is paused.');
        return memory.save(chat.room, {
          content: args.content,
          chatId: chat.id,
          chatTitle: chat.title,
          requireEnabled: true,
        });
      });
      stateChanged = true;
      payload = {
        saved: true,
        duplicate: saved.duplicate,
        id: saved.entry.id,
        content: saved.entry.content,
      };
      entryLog = {
        tool: fn,
        id: saved.entry.id,
        content: saved.entry.content,
        duplicate: saved.duplicate,
        status: 'ok',
        at: Date.now(),
      };
      if (liveProfile.notices && !saved.duplicate)
        notices.push({
          room: chat.room,
          action: 'save',
          id: saved.entry.id,
          content: saved.entry.content,
        });
    } else if (fn === 'memory_update') {
      const updated = transaction(() => {
        ensure(!installedApps.isPaused(BUILTIN_APP_IDS.memory), 'Character Memory is paused.');
        return memory.update(chat.room, args.id, args.content, { requireEnabled: true });
      });
      stateChanged = true;
      payload = { updated: true, id: updated.id, content: updated.content };
      entryLog = {
        tool: fn,
        id: updated.id,
        content: updated.content,
        status: 'ok',
        at: Date.now(),
      };
      if (liveProfile.notices)
        notices.push({
          room: chat.room,
          action: 'update',
          id: updated.id,
          content: updated.content,
        });
    } else if (fn === 'memory_delete') {
      const removed = transaction(() => {
        ensure(!installedApps.isPaused(BUILTIN_APP_IDS.memory), 'Character Memory is paused.');
        return memory.remove(chat.room, args.id, { requireEnabled: true });
      });
      stateChanged = true;
      payload = { deleted: true, id: removed.id };
      entryLog = {
        tool: fn,
        id: removed.id,
        status: 'ok',
        at: Date.now(),
      };
      if (liveProfile.notices)
        notices.push({ room: chat.room, action: 'delete', id: removed.id });
    } else {
      payload = { error: 'Unknown tool: ' + fn };
      entryLog = { tool: fn, status: 'error', error: payload.error, at: Date.now() };
    }
    return {payload, entryLog, stateChanged};
  };
}
