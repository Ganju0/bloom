// @ts-check
import { ensure } from './validation.mjs';
import { BUILTIN_APP_IDS } from './app-tools.mjs';
import { extractCanvasHtml, extractCanvasTitle } from './canvas.mjs';
import { paginateTextLines, applyTextPatch } from './pi-host-tools.mjs';

export function createCanvasTool({ installedApps, pathTo, one, recordCanvasRun }) {
  return function executeCanvas({ fn, args, parseError, overBudget, offered }, { chat, before, info, canvasDraft }) {
    let payload, entryLog;
    if (parseError) {
      payload = { error: parseError };
      entryLog = { tool: fn, status: 'error', error: parseError, at: Date.now() };
    } else if (installedApps.isPaused(BUILTIN_APP_IDS.canvas)) {
      payload = { error: 'Web apps and Canvas are paused.' };
      entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
    } else if (overBudget) {
      payload = { error: 'Tool call limit reached for this turn.' };
      entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
    } else if (!offered) {
      payload = { error: 'This action was not offered for this reply.' };
      entryLog = { tool: fn, status: 'blocked', error: payload.error, at: Date.now() };
    } else {
      try {
        const branchTurns = pathTo(chat.id, info.id || before, chat);
        const branchCanvases = [];
        branchTurns.forEach((t, idx) => {
          if (t.role !== 'assistant') return;
          const h = extractCanvasHtml(t.content);
          if (!h) return;
          branchCanvases.push({
            turnId: t.id,
            messageIndex: idx + 1,
            title: extractCanvasTitle(h) || 'Interactive HTML canvas',
            html: h,
            lines: h.split('\n').length,
            bytes: Buffer.byteLength(h, 'utf8'),
          });
        });

        const requestedTurnId = String(args.turnId || '').trim();
        const useStaged =
          Boolean(canvasDraft.html) && (!requestedTurnId || requestedTurnId === canvasDraft.turn || requestedTurnId === 'staged');
        const targetCanvas = useStaged
          ? {
              turnId: canvasDraft.turn || 'staged',
              title: extractCanvasTitle(canvasDraft.html) || 'Staged HTML canvas',
              html: canvasDraft.html,
            }
          : requestedTurnId
            ? branchCanvases.find((c) => c.turnId === requestedTurnId)
            : branchCanvases.at(-1);

        ensure(
          targetCanvas,
          requestedTurnId
            ? `No inline HTML canvas found for turnId "${requestedTurnId}" on this chat branch.`
            : 'No inline HTML canvas exists on this chat branch yet.',
        );

        if (fn === 'canvas_read') {
          const page = paginateTextLines(targetCanvas.html, { offset: args.offset, limit: args.limit });
          const linkedApp = one(
            'SELECT id, title, version FROM vault_apps WHERE room=? AND source_turn=? AND deleted_at IS NULL',
            chat.room,
            targetCanvas.turnId,
          );
          payload = {
            turnId: targetCanvas.turnId,
            title: targetCanvas.title,
            stagedInThisReply: useStaged,
            ...(linkedApp ? { installedWebApp: { appId: linkedApp.id, title: linkedApp.title, version: linkedApp.version } } : {}),
            canvases: branchCanvases.map(({ html: _h, ...meta }) => meta),
            ...page,
          };
          entryLog = { tool: fn, status: 'ok', summary: `Read inline HTML canvas · ${targetCanvas.title}`, at: Date.now() };
        } else if (fn === 'canvas_edit') {
          const patched = applyTextPatch(targetCanvas.html, {
            oldText: args.oldText,
            newText: args.newText,
            edits: args.edits,
            label: targetCanvas.title || 'HTML canvas',
          });
          ensure(Buffer.byteLength(patched.content, 'utf8') <= 512 * 1024, 'Patched HTML canvas exceeds 512 KB limit.');
          ensure(
            Boolean(extractCanvasHtml(patched.content) || /<html[\s>]/i.test(patched.content)),
            'Patched content is no longer a complete HTML document.',
          );
          canvasDraft.html = patched.content.trim();
          canvasDraft.turn = targetCanvas.turnId;
          recordCanvasRun();
          payload = {
            status: 'staged_for_reply',
            sourceTurnId: targetCanvas.turnId,
            title: extractCanvasTitle(canvasDraft.html) || targetCanvas.title,
            edits_applied: patched.edits_applied,
            first_changed_line: patched.first_changed_line,
            diff: patched.diff,
            note: 'The updated interactive HTML canvas will be attached to your reply automatically — do not paste the full HTML block again.',
          };
          entryLog = { tool: fn, status: 'ok', summary: `Edited inline HTML canvas · ${targetCanvas.title}`, at: Date.now() };
        }
      } catch (toolError) {
        const msg = toolError instanceof Error ? toolError.message : String(toolError);
        payload = { error: msg };
        entryLog = { tool: fn, status: 'error', error: msg, at: Date.now() };
      }
    }
    return {payload, entryLog};
  };
}
