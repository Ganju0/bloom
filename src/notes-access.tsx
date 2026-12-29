import { useId, useState } from 'react';
import { describeFileGrant } from './file-access';
import { AppActivity } from './activity';
import { promptTools } from '../server/prompt.mjs';
import { extractCanvasHtml } from '../server/canvas-html.mjs';
import { fileGrant, notesGrant, pausedBuiltins } from '../server/app-tools.mjs';
import {
  api,
  branch,
  type Chat,
  type Connection,
  type ModelChoice,
  type DiagnosticDisclosure,
  type DiagnosticState,
  type InstalledApp,
  type FileGrant,
  type NoteGrant,
  type Note,
  type Room,
  type Thread,
} from './api';
import { LinkRow, Switch } from './menus';
import { PiModelSelect } from './pi-model';
import { Icon } from './ui';
import './settings-tools.css';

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
  const hostDetail = useId();
  const [inspecting, setInspecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; host: boolean }>();

  const room = access.character;
  const paused = pausedBuiltins(access.installedApps);
  const notes = room.noteGrants ?? [];
  const files = room.fileGrants ?? [];
  const activeNotes: NoteGrant | undefined = notesGrant(notes, access.chat.id);
  const activeFiles: FileGrant | undefined = fileGrant(files, access.chat.id);
  // Changing an unrelated chat must not overwrite narrower settings on other branches.
  const newNotesScope = notes.length ? 'chat' : 'room';
  const newFilesScope = files.some(g => !g.htmlRevision) ? 'chat' : 'room';
  const noteScope = activeNotes?.scope ?? newNotesScope;
  const noteDuration = activeNotes && !activeNotes.enabled ? 'In use for this reply' :
    noteScope === 'once' ? 'Next reply' : noteScope === 'chat' ? 'This chat' : 'All chats in this room';
  const selected = activeNotes && !activeNotes.notes.includes('*') ? activeNotes.notes : null;
  const noteDetail = selected
    ? 'Read only · ' + (selected.length === 1 ? access.notes.find(n => n.id === selected[0])?.title || '1 note'
      : selected.length + ' notes') + ' · ' + noteDuration
    : 'Read, edit and create notes · ' + noteDuration;
  const standing: FileGrant | undefined = activeFiles?.chat ? fileGrant(files, null) : undefined;
  const fileDetail = activeFiles
    ? describeFileGrant(activeFiles)
    : 'Read, edit and create .md and .txt files · ' + (newFilesScope === 'chat' ? 'This chat' : 'All chats in this room');
  const comfy = room.comfy || { enabled: true, confirm: false, active: false };
  const comfyOn = Boolean(comfy.enabled);
  // A pre-upgrade server would interpret piWebApps as a host grant too.
  const separateGrants = typeof room.piHost === 'boolean';
  const piWebAppsOn = Boolean(room.piWebApps);
  const piHostOn = Boolean(room.piHost);
  const coding = room.piCodingModel;
  const codingChoice = coding && access.choices.find(c => c.connectionId === coding.connection &&
    c.baseModel === coding.model && c.custom?.id === coding.preset && (!c.supported || c.supported.includes('tools')) &&
    access.connections.some(conn => conn.id === c.connectionId && conn.url === coding.url));
  const cardOn = Boolean(room.characterGrant);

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

  async function runChange(fn: () => Promise<void>, host = false) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      await access.refresh();
    } catch (e) {
      setError({ host, message: e instanceof Error ? e.message : 'Could not update permission.' });
    } finally {
      setBusy(false);
    }
  }

  function toggleNotes(next: boolean) {
    return runChange(async () => {
      await api('notesAccess', {
        room: room.id,
        chat: access.chat.id,
        scope: next ? newNotesScope : 'off',
        expected: notes.map(g => g.revision),
        allNotes: next,
      });
    });
  }

  function toggleFiles(next: boolean) {
    return runChange(async () => {
      await api('fileAccess', {
        room: room.id,
        chat: access.chat.id,
        scope: next ? newFilesScope : 'off',
        expected: files.map(g => g.revision),
        files: !next && activeFiles?.htmlRevision ? activeFiles.files : undefined,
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
    }, 'piHost' in patch);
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

  function changeCardMode(next: 'off' | 'card' | 'images') {
    return runChange(async () => {
      await api('characterAccess', {
        room: room.id,
        mode: next,
        expected: room.characterGrant?.revision ?? null,
      });
    });
  }

  if (inspecting) {
    return <AppActivity room={room} thread={access.thread} back={() => setInspecting(false)} />;
  }

  return (
    <div className="stack accessPanel">
      <div className="row"><h3>{room.card.name}</h3></div>

      {error && !error.host && <small role="alert">{error.message}</small>}
      {!separateGrants && <small role="alert">Update the server and reload to manage HTML Apps and shell access separately.</small>}

      <div className="group toolGrants characterGrants">
        <Switch
          label="HTML Apps"
          icon="AppWindow"
          disabled={busy || !separateGrants}
          paused={paused.canvas}
          detail="Read, build and edit apps in this room. Bloom saves each version."
          checked={piWebAppsOn}
          change={(piWebApps) => void togglePi({ piWebApps })}
        />
        {separateGrants && piWebAppsOn && !paused.canvas && (
          <label className="settingRow nested">
            <span className="piModelField">
              Coding model
              <PiModelSelect choices={access.choices} value={coding ? codingChoice?.id || 'unavailable' : ''}
                change={changeCodingModel} allowChat disabled={busy} />
              <small>Pi sends this model the build request and any app code it reads.</small>
            </span>
          </label>
        )}
        {activeFiles && (activeFiles.htmlRevision || standing) && !paused.files ? (
          <div className="settingRow fileShare">
            <Icon name="Folder" size={18} />
            <span>Shared Files
              <small>{fileDetail}</small>
              {standing && <small>After sharing ends · {describeFileGrant(standing)}</small>}
            </span>
            <button type="button" disabled={busy || !activeFiles.enabled}
              onClick={() => void toggleFiles(false)}>End share</button>
          </div>
        ) : (
          <Switch
            label="Shared Files"
            disabled={busy || activeFiles?.enabled === false}
            paused={paused.files}
            icon="Folder"
            detail={fileDetail}
            checked={!!activeFiles}
            change={(next) => void toggleFiles(next)}
          />
        )}
        <Switch
          label="Room notes"
          disabled={busy || activeNotes?.enabled === false}
          paused={paused.notes}
          icon="FileText"
          detail={noteDetail}
          checked={!!activeNotes}
          change={(next) => void toggleNotes(next)}
        />
        <Switch
          label="Memory"
          disabled={busy}
          paused={paused.memory}
          icon="Brain"
          detail="Search and save memories across this character’s chats."
          checked={!!room.memory?.enabled}
          change={(next) => void toggleMemory(next)}
        />
        <Switch
          label="Character card editing"
          icon="CircleUserRound"
          disabled={busy}
          paused={paused.character}
          detail={cardOn
            ? 'You review edits in chat. Changing card or artwork access clears pending edits.'
            : 'Read the card and suggest changes for your review.'}
          checked={cardOn}
          change={(on) => void changeCardMode(on ? 'card' : 'off')}
        />
        {cardOn && !paused.character && (
          <Switch
            nested
            label="Include artwork"
            disabled={busy}
            detail="Browse Gallery details and suggest portraits or wallpapers."
            checked={!!room.characterGrant?.images}
            change={(on) => void changeCardMode(on ? 'images' : 'card')}
          />
        )}
        <Switch
          label="ComfyUI tools"
          disabled={busy}
          paused={paused.comfy}
          icon="Images"
          detail="Manage workflows and generate media."
          checked={comfyOn}
          change={(enabled) => void toggleComfy({ enabled })}
        />
        {comfyOn && !paused.comfy && (
          <Switch
            nested
            label="Ask before running ComfyUI"
            disabled={busy}
            checked={comfy.confirm}
            change={(confirm) => void toggleComfy({ confirm })}
          />
        )}
        {comfy.hordeReady && (
          <Switch
            label="AI Horde tools"
            disabled={busy}
            paused={paused.comfy}
            icon="Sparkles"
            detail="Send image prompts to external workers after you approve each request."
            checked={!!comfy.horde}
            change={(horde) => void toggleComfy({ horde })}
          />
        )}
        <Switch
          label="Unlimited tool calls"
          icon="RefreshCw"
          disabled={busy}
          detail="Lift the limit of 4 rounds and 8 calls per reply."
          checked={!!room.unlimitedTools}
          change={(unlimited) => void toggleComfy({ unlimited })}
        />
      </div>

      <div className="stack accessScope">
        <h3>Host access</h3>
        {error?.host && <small role="alert">{error.message}</small>}
        <div className="group toolGrants">
          <div className="settingRow">
            <Icon name="Terminal" size={18} />
            <span>
              Pi Agent &amp; shell
              <small id={hostDetail}>Let <bdi>{room.card.name}</bdi> run Bash commands and read or change files on the computer running Bloom. Pi can edit apps, notes and files across rooms.</small>
            </span>
            <i />
            {/* Only the switch can change host access, including after a Settings search. */}
            <button type="button" className="settingRow toolToggle" role="switch" aria-label="Pi Agent & shell"
              aria-describedby={hostDetail} aria-checked={piHostOn} disabled={busy || !separateGrants}
              onClick={() => void togglePi({ piHost: !piHostOn })}>
              <b className="switchRail" />
            </button>
          </div>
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
