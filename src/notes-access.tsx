import { useState } from 'react';
import { AppActivity } from './activity';
import { promptTools } from '../server/prompt.mjs';
import { extractCanvasHtml } from '../server/canvas-html.mjs';
import { BUILTIN_APP_IDS, fileGrant, notesGrant, pausedBuiltins } from '../server/app-tools.mjs';
import {
  api,
  branch,
  type Chat,
  type Connection,
  type ModelChoice,
  type DiagnosticDisclosure,
  type DiagnosticState,
  type InstalledApp,
  type Note,
  type Room,
  type Thread,
} from './api';
import { LinkRow, Switch } from './menus';
import { PiModelSelect } from './pi-model';
import { Icon } from './ui';

export type AccessProps = {
  character: Room;
  chat: Chat;
  chats: Chat[];
  notes: Note[];
  thread: Thread;
  model: string;
  choices: ModelChoice[];
  connections: Connection[];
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
  const textFiles = activeFiles?.htmlRevision ? fileGrant(room.fileGrants, null) : activeFiles;
  const filesOn = Boolean(textFiles?.enabled) && !paused.files;
  const memoryOn = Boolean(room.memory?.enabled) && !paused.memory;
  const comfy = room.comfy || { enabled: true, confirm: false, active: false };
  const comfyOn = Boolean(comfy.enabled) && !paused.comfy;
  // A pre-upgrade server would interpret piWebApps as a host grant too.
  const separateGrants = typeof room.piHost === 'boolean';
  const piWebAppsOn = Boolean(room.piWebApps) && !paused.canvas;
  const piHostOn = Boolean(room.piHost);
  const coding = room.piCodingModel;
  const codingChoice = coding && access.choices.find(c => c.connectionId === coding.connection &&
    c.baseModel === coding.model && c.custom?.id === coding.preset && (!c.supported || c.supported.includes('tools')) &&
    access.connections.some(conn => conn.id === c.connectionId && conn.url === coding.url));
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
          room,
          hasBranchCanvas ? { enabled: true } : null,
        ).tools
      : null;

  // Pausing an installed app is global. Per-character switches must never resume it.
  const pausedNames = [
    paused.canvas && 'HTML Apps', paused.files && 'Shared Files', paused.notes && 'Room notes',
    paused.memory && 'Memory', paused.character && 'Character editing', paused.comfy && 'Media Studio',
  ].filter(Boolean);
  const allOptionalOn =
    piWebAppsOn &&
    piHostOn &&
    filesOn &&
    notesOn &&
    memoryOn &&
    cardMode === 'images' &&
    comfyOn &&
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
      await api('memoryProfile', { room: room.id, enabled: next });
    });
  }

  function togglePi(patch: { piWebApps: boolean } | { piHost: boolean }) {
    return runChange(async () => {
      await api('roomToolOptions', { room: room.id, ...patch });
    });
  }

  function changeCodingModel(id: string) {
    return runChange(async () => {
      const choice = access.choices.find(c => c.id === id);
      if (id && !choice) throw Error('Choose an available coding model.');
      await api('piCodingModel', { room: room.id, expected: coding ?? null, selection: choice ? {
        connection: choice.connectionId, model: choice.baseModel, preset: choice.custom?.id,
        url: access.connections.find(conn => conn.id === choice.connectionId)?.url,
      } : null });
    });
  }

  function toggleComfy(patch: { enabled?: boolean; confirm?: boolean; horde?: boolean; unlimited?: boolean }) {
    return runChange(async () => {
      if ('horde' in patch || 'unlimited' in patch) {
        await api('roomToolOptions', { room: room.id, baseUrl: access.hordeBase, ...patch });
      } else {
        await api('comfyGrant', { room: room.id, ...patch });
      }
    });
  }

  function changeCardMode(next: string) {
    return runChange(async () => {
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
        await api('roomToolOptions', { room: room.id, piWebApps: true, piHost: true, unlimited: true });
        await api('fileAccess', { room: room.id, chat: access.chat.id, scope: 'room', mode: 'direct', allFiles: true });
        await api('notesAccess', { room: room.id, chat: access.chat.id, scope: 'room', allNotes: true });
        await api('memoryProfile', { room: room.id, enabled: true });
        await api('characterAccess', { room: room.id, mode: 'images', expected: room.characterGrant?.revision ?? null });
        await api('comfyGrant', { room: room.id, enabled: true });
      } else {
        await api('roomToolOptions', { room: room.id, piWebApps: false, piHost: false, unlimited: false, horde: false });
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
    <div className="stack accessPanel">
      <div className="row" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>{room.card.name}</h3>
        <i />
        <button
          type="button"
          className="quiet"
          disabled={busy || !separateGrants || pausedNames.length > 0}
          onClick={() => void toggleAllTools(!allOptionalOn)}
        >
          {allOptionalOn ? 'Restrict access' : 'Enable tools and shell'}
        </button>
      </div>

      {error && <small role="alert">{error}</small>}
      {!separateGrants && <small role="alert">Update the server and reload to manage HTML Apps and shell access separately.</small>}

      {!!pausedNames.length && (
        <small role="status">Paused in Apps &amp; Jobs · {pausedNames.join(', ')}</small>
      )}
      <div className="group toolGrants characterGrants">
        <Switch
          label="HTML Apps"
          icon="AppWindow"
          disabled={busy || !separateGrants || paused.canvas}
          detail="Build and edit HTML apps in this room. Changes save directly with version history."
          checked={piWebAppsOn}
          change={(piWebApps) => void togglePi({ piWebApps })}
        />
        {separateGrants && piWebAppsOn && (
          <label className="settingRow nested">
            <span className="piModelField">
              Coding model
              <PiModelSelect choices={access.choices} value={coding ? codingChoice?.id || 'unavailable' : ''}
                change={changeCodingModel} allowChat disabled={busy} />
              <small>Pi sends this model the build request and any app code it reads.</small>
            </span>
          </label>
        )}
        <Switch
          label="Pi Agent & shell"
          icon="Terminal"
          disabled={busy || !separateGrants}
          detail="Run commands and read or write host files. Pi can also edit apps, notes and files across rooms."
          checked={piHostOn}
          change={(piHost) => void togglePi({ piHost })}
        />
        <Switch
          label="Shared Files"
          disabled={busy || paused.files}
          icon="Folder"
          detail={activeFiles?.htmlRevision ? (filesOn ? 'Text access resumes after the next reply.' :
            'Text access is off. One HTML upload is shared separately in Files.') :
            'Read, edit and create .md and .txt files. Share HTML separately in Files.'}
          checked={filesOn}
          change={(next) => void toggleFiles(next)}
        />
        <Switch
          label="Room notes"
          disabled={busy || paused.notes}
          icon="FileText"
          detail="Read, edit and create notes in this room"
          checked={notesOn}
          change={(next) => void toggleNotes(next)}
        />
        <Switch
          label="Memory"
          disabled={busy || paused.memory}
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
            disabled={busy || paused.character}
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
          disabled={busy || paused.comfy}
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
            disabled={busy || paused.comfy}
            icon="Sparkles"
            detail="Send image prompts to external community workers (asks each time)"
            checked={!!comfy.horde}
            change={(horde) => void toggleComfy({ horde })}
          />
        )}
        <Switch
          label="Unlimited tool calls"
          icon="RefreshCw"
          detail={room.unlimitedTools ? 'Uncapped tool rounds per reply (Stop interrupts)' : 'Limit of 4 rounds and 8 calls per reply'}
          checked={!!room.unlimitedTools}
          change={(unlimited) => void toggleComfy({ unlimited })}
        />
      </div>

      <div className="stack accessScope">
        <h3>All characters</h3>
        <div className="group toolGrants">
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
        </div>
        <h3>This chat</h3>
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
