import { useState } from 'react';
import { AppActivity } from './activity';
import { promptTools } from '../server/prompt.mjs';
import { extractCanvasHtml } from '../server/canvas-html.mjs';
import { BUILTIN_APP_IDS, fileGrant, notesGrant, pausedBuiltins } from '../server/app-tools.mjs';
import {
  api,
  branch,
  type Chat,
  type DiagnosticDisclosure,
  type DiagnosticState,
  type InstalledApp,
  type Note,
  type Room,
  type Thread,
} from './api';
import { LinkRow, Switch } from './menus';
import { Icon } from './ui';

export type AccessProps = {
  character: Room;
  chat: Chat;
  chats: Chat[];
  notes: Note[];
  thread: Thread;
  model: string;
  supported?: string[];
  comparing?: boolean;
  diagnostics?: DiagnosticState;
  hordeBase?: string;
  installedApps?: InstalledApp[];
  refresh: () => Promise<void>;
};

export function AppPermissions({ access }: { access: AccessProps }) {
  const [inspecting, setInspecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const room = access.character;
  const paused = pausedBuiltins(access.installedApps);
  const activeNotes = notesGrant(room.noteGrants, access.chat.id);
  const activeFiles = fileGrant(room.fileGrants, access.chat.id);
  const notesOn = Boolean(activeNotes?.enabled) && !paused.notes;
  const filesOn = Boolean(activeFiles?.enabled) && !paused.files;
  const memoryOn = Boolean(room.memory?.enabled) && !paused.memory;
  const comfy = room.comfy || { enabled: true, confirm: false, active: false };
  const comfyOn = Boolean(comfy.enabled) && !paused.comfy;
  const piWebAppsOn = Boolean(room.piWebApps);
  const liveViewsOn = !paused.view;
  const desktopOn = !paused.desktop;
  const cardMode = paused.character
    ? 'off'
    : room.characterGrant?.images
      ? 'images'
      : room.characterGrant
        ? 'card'
        : 'off';

  const hasBranchCanvas = branch(access.thread).some(
    (t) => t.role === 'assistant' && Boolean(extractCanvasHtml(t.content)),
  );
  const tools =
    access.model && !access.comparing && !room.group
      ? promptTools(
          room.memory,
          comfy.active ? comfy : null,
          access.supported,
          activeNotes,
          room.characterGrant,
          access.thread.liveView,
          paused,
          activeFiles,
          { enabled: true },
          access.thread.displayValues,
          room.piWebApps ? { enabled: true } : null,
          hasBranchCanvas ? { enabled: true } : null,
        ).tools
      : null;

  const allOptionalOn =
    piWebAppsOn &&
    filesOn &&
    notesOn &&
    memoryOn &&
    cardMode === 'images' &&
    liveViewsOn &&
    desktopOn &&
    Boolean(room.unlimitedTools);

  async function runChange(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
      await access.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update permission.');
    } finally {
      setBusy(false);
    }
  }

  function toggleNotes(next: boolean) {
    return runChange(async () => {
      if (next && paused.notes) await api('appPause', { id: BUILTIN_APP_IDS.notes, paused: false });
      await api('notesAccess', {
        room: room.id,
        chat: access.chat.id,
        scope: next ? 'room' : 'off',
        allNotes: next,
      });
    });
  }

  function toggleFiles(next: boolean) {
    return runChange(async () => {
      if (next && paused.files) await api('appPause', { id: BUILTIN_APP_IDS.files, paused: false });
      await api('fileAccess', {
        room: room.id,
        chat: access.chat.id,
        scope: next ? 'room' : 'off',
        mode: 'direct',
        allFiles: next,
      });
    });
  }

  function toggleMemory(next: boolean) {
    return runChange(async () => {
      if (next && paused.memory) await api('appPause', { id: BUILTIN_APP_IDS.memory, paused: false });
      await api('memoryProfile', { room: room.id, enabled: next });
    });
  }

  function togglePiWebApps(next: boolean) {
    return runChange(async () => {
      if (next && paused.canvas) await api('appPause', { id: BUILTIN_APP_IDS.canvas, paused: false });
      await api('roomToolOptions', { room: room.id, baseUrl: access.hordeBase, piWebApps: next });
    });
  }

  function toggleComfy(patch: { enabled?: boolean; confirm?: boolean; horde?: boolean; unlimited?: boolean }) {
    return runChange(async () => {
      if (patch.enabled && paused.comfy) await api('appPause', { id: BUILTIN_APP_IDS.comfy, paused: false });
      if ('horde' in patch || 'unlimited' in patch) {
        await api('roomToolOptions', { room: room.id, baseUrl: access.hordeBase, ...patch });
      } else {
        await api('comfyGrant', { room: room.id, ...patch });
      }
    });
  }

  function changeCardMode(next: string) {
    return runChange(async () => {
      if (next !== 'off' && paused.character) await api('appPause', { id: BUILTIN_APP_IDS.character, paused: false });
      await api('characterAccess', {
        room: room.id,
        mode: next,
        expected: room.characterGrant?.revision ?? null,
      });
    });
  }

  function toggleBuiltin(builtinId: string, enabled: boolean) {
    return runChange(async () => {
      await api('appPause', { id: builtinId, paused: !enabled });
    });
  }

  function toggleAllTools(enable: boolean) {
    return runChange(async () => {
      if (enable) {
        for (const [isPausedFlag, id] of [
          [paused.canvas, BUILTIN_APP_IDS.canvas],
          [paused.files, BUILTIN_APP_IDS.files],
          [paused.notes, BUILTIN_APP_IDS.notes],
          [paused.memory, BUILTIN_APP_IDS.memory],
          [paused.character, BUILTIN_APP_IDS.character],
          [paused.view, BUILTIN_APP_IDS.view],
          [paused.desktop, BUILTIN_APP_IDS.desktop],
          [paused.comfy, BUILTIN_APP_IDS.comfy],
        ] as const) {
          if (isPausedFlag) await api('appPause', { id, paused: false });
        }
        await api('roomToolOptions', { room: room.id, baseUrl: access.hordeBase, piWebApps: true, unlimited: true });
        await api('fileAccess', { room: room.id, chat: access.chat.id, scope: 'room', mode: 'direct', allFiles: true });
        await api('notesAccess', { room: room.id, chat: access.chat.id, scope: 'room', allNotes: true });
        await api('memoryProfile', { room: room.id, enabled: true });
        await api('characterAccess', { room: room.id, mode: 'images', expected: room.characterGrant?.revision ?? null });
        await api('comfyGrant', { room: room.id, enabled: true });
      } else {
        await api('roomToolOptions', { room: room.id, baseUrl: access.hordeBase, piWebApps: false, unlimited: false, horde: false });
        await api('fileAccess', { room: room.id, chat: access.chat.id, scope: 'off' });
        await api('notesAccess', { room: room.id, chat: access.chat.id, scope: 'off' });
        await api('characterAccess', { room: room.id, mode: 'off', expected: room.characterGrant?.revision ?? null });
      }
    });
  }

  if (inspecting) {
    return <AppActivity room={room} thread={access.thread} back={() => setInspecting(false)} />;
  }

  return (
    <div className="stack">
      <div className="row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>{room.card.name}</h3>
        <i />
        <button
          type="button"
          className="quiet"
          disabled={busy}
          onClick={() => void toggleAllTools(!allOptionalOn)}
        >
          {allOptionalOn ? 'Reset to defaults' : 'Enable all tools'}
        </button>
      </div>

      {error && <small role="alert">{error}</small>}

      <div className="group toolGrants">
        <Switch
          label="Pi Agent & shell"
          icon="Terminal"
          detail="Run bash commands, read and edit host files, and build web apps"
          checked={piWebAppsOn}
          change={(next) => void togglePiWebApps(next)}
        />
        <Switch
          label="Shared Files"
          icon="Folder"
          detail="Read, edit and create .md and .txt files (previous versions saved in History)"
          checked={filesOn}
          change={(next) => void toggleFiles(next)}
        />
        <Switch
          label="Room notes"
          icon="FileText"
          detail="Read, edit and create notes in this room"
          checked={notesOn}
          change={(next) => void toggleNotes(next)}
        />
        <Switch
          label="Memory"
          icon="Brain"
          detail="Search and save memories across chats with this character"
          checked={memoryOn}
          change={(next) => void toggleMemory(next)}
        />
        <div className="settingRow" style={{ gap: 10 }}>
          <Icon name="CircleUserRound" size={18} />
          <span style={{ flex: '1 1 auto' }}>
            Character card editing
            <small>Read card fields and propose reviewed edits in chat</small>
          </span>
          <select
            aria-label="Character card editing"
            value={cardMode}
            disabled={busy}
            onChange={(e) => void changeCardMode(e.target.value)}
            style={{ width: 'auto', minWidth: 120 }}
          >
            <option value="off">Off</option>
            <option value="card">Card text</option>
            <option value="images">Card + artwork</option>
          </select>
        </div>
        <Switch
          label="ComfyUI tools"
          icon="Images"
          detail="Manage workflows and generate media"
          checked={comfyOn}
          change={(enabled) => void toggleComfy({ enabled })}
        />
        {comfyOn && (
          <Switch
            nested
            label="Ask before running"
            detail="Approve each ComfyUI job before it starts"
            checked={comfy.confirm}
            change={(confirm) => void toggleComfy({ confirm })}
          />
        )}
        {comfy.hordeReady && (
          <Switch
            label="AI Horde tools"
            icon="Sparkles"
            detail="Send image prompts to external community workers (asks each time)"
            checked={!!comfy.horde}
            change={(horde) => void toggleComfy({ horde })}
          />
        )}
        <Switch
          label="Live views"
          icon="PanelsTopLeft"
          detail="Allow branch stats, meters, maps and choice panels"
          checked={liveViewsOn}
          change={(next) => void toggleBuiltin(BUILTIN_APP_IDS.view, next)}
        />
        <Switch
          label="Desktop styling"
          icon="Palette"
          detail="Allow AI themes, wallpapers and ambient overlays (with Undo)"
          checked={desktopOn}
          change={(next) => void toggleBuiltin(BUILTIN_APP_IDS.desktop, next)}
        />
        <Switch
          label="Unlimited tool calls"
          icon="RefreshCw"
          detail={room.unlimitedTools ? 'Uncapped tool rounds per reply (Stop interrupts)' : 'Limit of 4 rounds and 8 calls per reply'}
          checked={!!room.unlimitedTools}
          change={(unlimited) => void toggleComfy({ unlimited })}
        />
      </div>

      <div className="group">
        <LinkRow
          label="Chat activity"
          icon="Activity"
          detail={`Recent tool actions in ${access.chat.title}`}
          run={() => setInspecting(true)}
        />
      </div>

      {tools && tools.length > 0 && (
        <details className="toolNames">
          <summary>Tools active for next reply ({tools.length})</summary>
          <code>{tools.map((t) => t.function.name).join(', ')}</code>
        </details>
      )}
    </div>
  );
}

export function JobDiagnosticsInline({
  room,
  diagnostics,
  disclosures,
  refresh,
}: {
  room: string;
  diagnostics?: DiagnosticState;
  disclosures: DiagnosticDisclosure[];
  refresh: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const enabled = !!diagnostics?.enabled;

  async function toggle(next: boolean) {
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      await api('diagnosticSettings', { room, enabled: next, expectedRevision: diagnostics?.revision });
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not update job diagnostics.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack compact">
      <div className="group toolGrants">
        <Switch
          label="Job diagnostics"
          icon="Activity"
          detail="Allow previewing and explaining failed Media Studio jobs (excludes raw logs and paths)"
          checked={enabled}
          change={(next) => void toggle(next)}
        />
      </div>
      {err && <small role="alert">{err}</small>}
      {disclosures.length > 0 && (
        <details>
          <summary>Diagnostic disclosures ({disclosures.length})</summary>
          <div className="stack compact">
            {disclosures.map((d) => (
              <div className="stack compact noteReceipt" key={d.id}>
                <div className="row">
                  <strong>{d.workflowName}</strong>
                  <i />
                  <small>{d.destinationRemote ? 'Remote' : 'Local'} · {d.status}</small>
                </div>
                <small>{d.summary}</small>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
