import { proposalLifetime } from './character-edits.mjs';
import { validAppActionName } from './app-tools.mjs';

// The prompt inspector can hold raw queries, results and provider errors.
// Never serialize those call objects (or an unrecognized model-supplied name).
const actions = {
  memory_search: 'Search memories',
  memory_save: 'Save memory',
  memory_update: 'Update memory',
  memory_delete: 'Delete memory',
  comfy_list_workflows: 'List workflows',
  comfy_inspect_workflow: 'Inspect workflow',
  comfy_import_workflow: 'Import workflow',
  comfy_configure_ui: 'Configure workflow',
  comfy_list_models: 'List models',
  comfy_list_media: 'List Gallery media',
  comfy_send_to_studio: 'Prepare Studio draft',
  comfy_set_wallpaper: 'Change wallpaper',
  comfy_generate: 'Generate media',
  horde_list_models: 'List AI Horde models',
  horde_list_styles: 'List AI Horde styles',
  horde_send_to_studio: 'Prepare AI Horde draft',
  horde_generate: 'Generate AI Horde image',
  character_read: 'Read card field',
  character_images: 'List Gallery images',
  character_propose: 'Propose character edit',
  view_read: 'Read live view',
  view_create: 'Create live view',
  view_patch: 'Update live view',
  values_read: 'Read display values',
  values_set: 'Set display values',
  check_back: 'Request a check-in',
  app_read: 'Read shared app data',
  app_action: 'Run an app action',
  canvas_result: 'Offer Canvas result',
  canvas_dismiss: 'Dismiss Canvas result',
  canvas_install: 'Install room app',
  desktop_open: 'Request app window',
  canvas_read: 'Read HTML canvas',
  canvas_edit: 'Edit HTML canvas',
  vault_follow: 'Share one reply with a saved app',
  vault_send: 'Send reviewed app message',
  canvas_share: 'Share Canvas result',
  files_list: 'List permitted files',
  files_read: 'Read file',
  files_write: 'Write file',
  files_edit: 'Edit file',
  notes_list: 'List room notes',
  notes_read: 'Read room note',
  notes_write: 'Write room note',
  desktop_read: 'Read desktop settings',
  desktop_update: 'Style desktop',
  desktop_config: 'Saved desktops',
  pi_bash: 'Run bash command',
  pi_read: 'Read host file',
  pi_write: 'Write host file',
  pi_edit: 'Edit host file',
  pi_task: 'Delegate Pi task',
  pi_list_webapps: 'List room HTML apps',
  pi_read_webapp: 'Read room HTML app',
  pi_edit_webapp: 'Edit room HTML app',
  pi_build_webapp: 'Build HTML app via Pi',
};

export function actionLabel(tool) {
  return Object.hasOwn(actions, tool) ? actions[tool] : 'Unknown action';
}

// Only fixed labels or counts go in public turn metadata. Shell exit codes
// describe a process, not proof that it made the requested change.
export function actionOutcome(tool, result, log) {
  if (log?.status === 'blocked') return 'Blocked';
  if (result?.error) return tool === 'app_action' && log?.dispatchedAction ? 'Unconfirmed' : 'Failed';
  if (result?.staged) return 'Staged';
  if (log?.status === 'proposed' || result?.status === 'proposed') return 'Proposed';
  if (tool === 'pi_bash') {
    if (log?.background) return 'Started';
    if (Number.isInteger(result?.exit_code)) return 'Exit ' + result.exit_code;
  }
  if (tool === 'pi_read') {
    if (result?.kind === 'binary') return 'Binary file';
    if (result?.kind === 'directory') return result.entries.length + ' listed';
    if (result?.kind === 'file') {
      const lines = result.end_line - result.start_line + 1;
      return lines === 1 ? '1 line' : lines + ' lines';
    }
  }
  if (tool === 'pi_edit' && Number.isInteger(result?.edits_applied))
    return result.edits_applied === 1 ? '1 edit saved' : result.edits_applied + ' edits saved';
  if (tool === 'view_read' && !result?.block)
    return result?.scene ? result.scene.blocks.length + ' blocks' : 'No live view';
  if (tool === 'character_read' && (result?.text === 'null' || result?.text === '""')) return 'Empty field';
  if (tool === 'memory_search' && Number.isInteger(result?.count)) return result.count + ' found';
  if (tool === 'notes_list' && Array.isArray(result?.notes)) return result.notes.length + ' found';
  if (tool === 'memory_save' && result?.duplicate) return 'Already saved';
  if (log?.status === 'saved' || result?.saved === true || result?.status === 'created' || result?.status === 'updated' ||
      (log?.status === 'ok' && (tool === 'pi_write' || tool === 'pi_edit'))) return 'Saved';
  return 'Completed';
}

const valueReasons = {
  invalid_values: 'invalid values',
  stale_revision: 'stale revision',
  invalid_arguments: 'invalid arguments',
  too_many_values: 'too many values',
  values_too_large: 'too large',
  paused: 'paused',
  unavailable: 'not offered',
  conflicting_call: 'conflicting call',
  failed: 'rejected',
};

export function appHistory({all,run}) {
  // Reuse the original chat-scoped Notes ledger and its deletion policy.
  // Only Notes receipts contain reconstructable source references.
  function record(chat,job,turn,tool,status,detail={}) {
    const known=Object.hasOwn(actions,tool);
    let summary=actionLabel(tool);
    // Only a declared action that reached dispatch has a name here. A lost
    // acknowledgement can mean the app already applied it.
    if (tool==='app_action' && validAppActionName(detail.dispatchedAction)) {
      summary='Action · '+detail.dispatchedAction;
      if (status==='error') status='unconfirmed';
    }
    if(status==='ok') {
      if(tool==='desktop_config' && ['Save desktop','Apply desktop','Apply style'].includes(detail.summary)) summary=detail.summary;
      if(tool==='desktop_read' && detail.readDecoration) summary='Read decoration HTML';
      if(tool==='desktop_read' && detail.readCSS) summary='Read theme CSS';
      if(tool==='desktop_update' && ['Edit chat decoration','Edit room decoration','Clear chat decoration',
        'Clear room decoration','Decoration unchanged','Update desktop settings'].includes(detail.summary)) summary=detail.summary;
      if(tool==='memory_search') summary+=' · '+detail.results.length+' found';
      if(tool==='memory_save' && detail.duplicate) summary+=' · already saved';
      if(tool==='pi_bash' && detail.background) summary+=' · background';
      else if(tool==='pi_bash' && Number.isInteger(detail.exitCode)) summary+=' · exit '+detail.exitCode;
      if(tool==='view_create' || tool==='view_patch' || tool==='values_set' || tool==='character_propose') status='staged';
    } else if (tool === 'values_set') {
      const reason = valueReasons[detail.code];
      if (reason) summary += ' · ' + reason;
    }
    const media=(tool==='comfy_generate' || tool==='horde_generate') && detail.media;
    run('INSERT INTO app_activity VALUES(?,?,?,?,?,?,?,?)',chat,job,turn,
      known?tool:'unknown',status,summary,Date.now(),media?JSON.stringify({media}):'[]');
  }

  function finishViews(job,saved,valuesSaved=false) {
    run("UPDATE app_activity SET status=? WHERE job=? AND status='staged' AND tool IN ('view_create','view_patch')",
      saved?'saved':'discarded',job);
    run("UPDATE app_activity SET status=? WHERE job=? AND status='staged' AND tool='values_set'",
      valuesSaved?'saved':'discarded',job);
  }

  function recent(chat) {
    return all(`SELECT a.receipt,a.job,a.turn,a.tool,a.summary,a.at,j.status AS reply,
        CASE WHEN a.status='staged' AND a.tool='character_propose' THEN
          CASE WHEN d.status='pending' AND j.status='running' THEN 'staged'
               WHEN d.status='pending' AND (d.base!=coalesce(e.revision,'initial') OR d.at<?) THEN 'stale'
               ELSE coalesce(d.status,'discarded') END
          ELSE coalesce(m.status,a.status) END AS status
      FROM (SELECT rowid AS receipt,* FROM app_activity WHERE chat=?
        ORDER BY at DESC,rowid DESC LIMIT 30) a
      LEFT JOIN jobs j ON j.id=a.job AND j.chat=a.chat
      LEFT JOIN character_drafts d ON d.job=a.job AND d.chat=a.chat
      LEFT JOIN room_edits e ON e.room=d.room
      LEFT JOIN comfy_jobs m ON a.tool IN ('comfy_generate','horde_generate') AND m.id=json_extract(a.sources,'$.media')
        AND m.chat=a.chat AND m.turn=a.turn
      ORDER BY a.at DESC,a.receipt DESC`,Date.now()-proposalLifetime,chat);
  }
  return {record,recent,finishViews};
}
