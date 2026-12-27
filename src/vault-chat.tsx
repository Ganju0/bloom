import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { SceneDialogue, SceneDialogueButton } from './scene-dialogue';
import { LinkPanel, useReceived, type Proposal } from './vault-links';
import { api, type Chat, type VaultAppVersion, type VaultLauncher, type VaultWorldSave } from './api';
import { TaskPanel, type TaskProps } from './vault-task';
import { EditPanel } from './vault-edit';
import { VaultFrame, flushSelections } from './canvas';
import { Btn, Icon, pushEscapeLayer } from './ui';
import type { PromptProfile } from './inspector';
import './app-desktop.css';

type Props = TaskProps & {
  app: VaultLauncher;
  apps: VaultLauncher[];
  rooms?: { id: string; name: string }[];
  launch: (id: string) => void;
  chat: Chat;
  boundChat?: Chat;
  roomChats: Chat[];
  openChat: (chatId: string) => void;
  paused: boolean;
  canFollow: boolean;
  model: string;
  busy: boolean;
  profile: PromptProfile;
  fullscreen: boolean;
  setFullscreen: (open: boolean) => void;
  desktop: boolean;
  onUseDesktop: () => void;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  onAlertChange?: (alert: boolean) => void;
  onDeleted?: (title: string) => void;
  onRemoved?: (title: string) => void;
  onFollowing: (leaf: string) => void;
  sync: (chatId?: string) => Promise<unknown>;
};
type Ticket = { continuation?: object; ticket: string; job: string; leaf: string; contextId: string | null; chat: string };
type Snapshot = { text: string; status: string };
const revoke = (ticket: string) => void api('vaultRevoke', { ticket }).catch(() => {});

function formatTime(ms: number) {
  try {
    return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

export function StandaloneApp(props: Props) {
  const [port, connect] = useState<MessagePort | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [issue, reportIssue] = useState('');
  useLayoutEffect(()=>reportIssue(''),[props.app.id,props.app.version,reloadKey,props.app.chatId]);
  const inbox = useReceived(props.app, port, props.paused);
  const reloadFrame = useCallback(() => {
    void Promise.resolve(props.sync())
      .catch(() => {})
      .finally(() => setReloadKey((k) => k + 1));
  }, [props.sync]);
  return (
    <div className="standaloneHtml" data-desktop={props.desktop || undefined}>
      {props.paused && (
        <div className="vaultChat vaultChatOverlay">
          <small>Chat sharing paused in Settings → Apps</small>
        </div>
      )}
      <ChatBar issue={issue} dismissIssue={()=>reportIssue('')} key={props.app.id} {...props} inbox={inbox} port={port} onReloadFrame={reloadFrame} />
      <VaultFrame
        roomId={props.app.room}
        app={props.app}
        chatId={(props.boundChat ?? props.chat).id}
        leafId={(props.boundChat ?? props.chat).leaf || undefined}
        contextId={(props.boundChat ?? props.chat).contextId}
        paused={props.paused}
        reloadKey={reloadKey}
        onReload={reloadFrame}
        onIssue={reportIssue}
        onPort={connect}
      />
    </div>
  );
}

function ChatBar({
  issue, dismissIssue,
  app,
  chat,
  boundChat,
  roomChats,
  openChat,
  model,
  busy,
  paused,
  canFollow,
  profile,
  port,
  sync,
  onFollowing,
  choices,
  preferred,
  connections,
  apps,
  rooms = [],
  launch,
  inbox,
  fullscreen,
  setFullscreen,
  onUseDesktop,
  menuOpen,
  setMenuOpen,
  onAlertChange,
  onDeleted,
  onRemoved,
  onReloadFrame,
}: Props & { issue:string; dismissIssue:()=>void; port: MessagePort | null; inbox: ReturnType<typeof useReceived>; onReloadFrame: () => void }) {
  const dialogueOpen = !!useContext(SceneDialogue)?.owner;
  const [proposal, proposeEvent] = useState<Proposal>();
  const [links, showLinks] = useState(false);
  const [taskDraft, openTask] = useState<string>();
  const [editOpen, setEditOpen] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [confirmUnshare, setConfirmUnshare] = useState(false);
  const [unsharingApp, setUnsharingApp] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareTarget, setShareTarget] = useState('');
  const [shareCopyState, setShareCopyState] = useState(false);
  const [sharingApp, setSharingApp] = useState(false);
  const otherRooms = rooms.filter((r) => r.id !== app.room && r.id !== app.homeRoom);
  const homeRoomName = rooms.find((r) => r.id === app.homeRoom)?.name;
  const [bindingChat, setBindingChat] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versions, setVersions] = useState<VaultAppVersion[]>([]);
  const [versionsBusy, setVersionsBusy] = useState(false);
  const [versionsErr, setVersionsErr] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [forking, setForking] = useState(false);
  const [forkOpen, setForkOpen] = useState(false);
  const [worldOpen, setWorldOpen] = useState(false);
  const [worldSaves, setWorldSaves] = useState<VaultWorldSave[] | null>(null);
  const [worldBusy, setWorldBusy] = useState(false);
  const [worldErr, setWorldErr] = useState('');
  const [newWorldName, setNewWorldName] = useState('');
  const [shareTargets, setShareTargets] = useState<Record<string, string>>({});
  const [pendingLaunchId, setPendingLaunchId] = useState('');
  useEffect(() => {
    if (pendingLaunchId && apps.some((a) => a.id === pendingLaunchId)) {
      launch(pendingLaunchId);
      setPendingLaunchId('');
    }
  }, [pendingLaunchId, apps, launch]);
  const taskBusy = app.task?.status === 'running' || app.task?.status === 'queued';
  const [review, show] = useState(false);
  const [draft, edit] = useState('');
  const [message, report] = useState('');
  const [pending, wait] = useState(false);
  const [active, follow] = useState<Ticket>();
  const current = useRef(true);
  const draftEdited = useRef(false);
  const sendingRef = useRef(false);
  const effectiveChat = boundChat || chat;
  const saveMode = app.worldSaveId ? 'Shared world' : app.branchLinked ? 'Per branch' : 'Per room';
  const appScope = { room: app.room, appId: app.id, version: app.version };
  const cursor = {
    chat: effectiveChat.id,
    leaf: effectiveChat.leaf || null,
    contextId: effectiveChat.contextId ?? null,
  };
  const copySource = { ...appScope, ...cursor, branchLinked: !!app.branchLinked, worldSaveId: app.worldSaveId ?? null };
  const [target, select] = useState(cursor);
  const stale =
    !!boundChat &&
    target.chat === boundChat.id &&
    (target.leaf !== (boundChat.leaf || null) || target.contextId !== (boundChat.contextId ?? null));
  const authorizeRef = useRef<
    (send: boolean, overrideText?: string, overrideTarget?: typeof target, continuation?: object) => Promise<void>
  >(async () => {});

  const hasAlert = Boolean(proposal || taskBusy || inbox.error);
  useEffect(() => {
    onAlertChange?.(hasAlert);
  }, [hasAlert, onAlertChange]);

  useLayoutEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);

  useEffect(() => {
    if (menuOpen) {
      setWorldOpen(false);
      setForkOpen(false);
      show(false);
      showLinks(false);
      openTask(undefined);
      setEditOpen(false);
      setVersionsOpen(false);
      report('');
    } else {
      setConfirmUnshare(false);
      setShareOpen(false);
    }
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen && !worldOpen && !forkOpen && !versionsOpen && !review && (!fullscreen || dialogueOpen)) return;
    return pushEscapeLayer(() => {
      if (menuOpen) setMenuOpen(false);
      else if (worldOpen) setWorldOpen(false);
      else if (forkOpen) setForkOpen(false);
      else if (versionsOpen) setVersionsOpen(false);
      else if (review) {
        draftEdited.current = false;
        show(false);
        edit('');
        report('');
        port?.postMessage({ type: 'status', status: 'dismissed' });
      } else if (fullscreen) {
        setFullscreen(false);
      }
    });
  }, [menuOpen, worldOpen, forkOpen, versionsOpen, review, fullscreen, dialogueOpen, setMenuOpen, setFullscreen, port]);

  useLayoutEffect(() => {
    if (!port || paused) return;
    function propose({ data }: MessageEvent) {
      if (taskDraft !== undefined || editOpen || pending || sendingRef.current || active || links || proposal) return;
      if (review) {
        if (
          data?.type === 'propose' &&
          !draftEdited.current &&
          typeof data.text === 'string' &&
          data.text.trim() &&
          data.text.length <= 8000
        ) {
          select(cursor);
          edit(data.text);
          report('');
          port?.postMessage({ type: 'status', status: 'pending' });
        }
        return;
      }
      if (data?.type === 'event') {
        if (
          typeof data.action !== 'string' ||
          typeof data.name !== 'string' ||
          typeof data.json !== 'string' ||
          data.json.length > 2048 ||
          data.action.length > 96 ||
          data.name.length > 48
        )
          return;
        proposeEvent({
          action: data.action,
          name: data.name,
          json: data.json,
          icon: typeof data.icon === 'string' ? data.icon : '',
        });
        setMenuOpen(false);
        setVersionsOpen(false);
        showLinks(true);
        return;
      }
      if (
        !['task', 'propose'].includes(data?.type) ||
        typeof data.text !== 'string' ||
        !data.text.trim() ||
        data.text.length > 8000
      )
        return;
      if (data.type === 'task') {
        if (!taskBusy) {
          setMenuOpen(false);
          setVersionsOpen(false);
          openTask(data.text);
        }
        return;
      }
      if (busy) return;
      // Direct send for fresh user-initiated actions; fall back to review for background/scripted calls or when no model is selected.
      if (data.userInitiated && model) {
        setMenuOpen(false);
        setVersionsOpen(false);
        select(cursor);
        let continuation;
        if (typeof data.resume==='string' && new TextEncoder().encode(data.resume).length<=2048) {
          try {continuation=JSON.parse(data.resume)} catch {}
        }
        void authorizeRef.current(true, data.text, cursor,continuation);
        return;
      }
      draftEdited.current = false;
      setMenuOpen(false);
      setVersionsOpen(false);
      select(cursor);
      edit(data.text);
      report('');
      show(true);
      port?.postMessage({ type: 'status', status: 'pending' });
    }
    port.addEventListener('message', propose);
    port.start();
    return () => port.removeEventListener('message', propose);
  }, [
    port,
    paused,
    review,
    pending,
    active,
    busy,
    model,
    links,
    proposal,
    taskDraft,
    editOpen,
    taskBusy,
    effectiveChat.id,
    effectiveChat.leaf,
    effectiveChat.contextId,
    setMenuOpen,
  ]);

  // The first direct send binds a new chat and replaces the document. Keep
  // the one-reply ticket across its port handoff, only for the matching chat.
  useLayoutEffect(() => {
    if (active) return () => revoke(active.ticket);
  }, [active]);
  const previousChat = useRef(effectiveChat.id);
  useLayoutEffect(() => {
    if (active && (paused || (previousChat.current !== effectiveChat.id && active.chat !== effectiveChat.id)))
      follow(undefined);
    previousChat.current = effectiveChat.id;
  }, [active, effectiveChat.id, paused]);

  // Fetch only this authorized reply. Polling also covers a buffered event stream
  // and resumes from the latest saved checkpoint when a phone comes back.
  useLayoutEffect(() => {
    if (!active || !port || paused || active.chat !== effectiveChat.id) return;
    let disposed = false,
      reading = false,
      last: string | undefined;
    let timer: number;
    async function read() {
      if (disposed || reading || document.hidden) return;
      clearTimeout(timer);
      reading = true;
      try {
        const snapshot = await api<Snapshot>('vaultReply', {
          ...appScope,
          chat: active!.chat,
          ticket: active!.ticket,
        });
        if (disposed || document.hidden) return;
        if (snapshot.status !== 'running' || snapshot.text !== last) {
          port?.postMessage({ text: snapshot.text, status: snapshot.status, ...(active?.continuation && {continuation:active.continuation}) });
          last = snapshot.text;
        }
        if (snapshot.status !== 'running') {
          report('');
          const doneChat = active!.chat;
          follow(undefined);
          void sync(doneChat).catch(() => {});
          return;
        }
        report('');
        timer = window.setTimeout(read, 250);
      } catch (error) {
        if (disposed) return;
        if (error instanceof TypeError) {
          report('Reconnecting…');
          timer = window.setTimeout(read, 1500);
        } else {
          report((error as Error).message);
          port?.postMessage({ type: 'status', status: 'error' });
          follow(undefined);
        }
      } finally {
        reading = false;
      }
    }
    void read();
    document.addEventListener('visibilitychange', read);
    window.addEventListener('online', read);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', read);
      window.removeEventListener('online', read);
    };
  }, [active, port, paused, effectiveChat.id]);

  const loadVersions = useCallback(async () => {
    setVersionsBusy(true);
    setVersionsErr('');
    try {
      const res = await api<{ versions: VaultAppVersion[] }>('vaultAppVersions', {
        room: app.room,
        appId: app.id,
      });
      if (current.current) setVersions(res.versions || []);
    } catch (e) {
      if (current.current)
        setVersionsErr(e instanceof Error ? e.message : 'Could not load versions.');
    } finally {
      if (current.current) setVersionsBusy(false);
    }
  }, [app.room, app.id]);

  function showVersions() {
    setMenuOpen(false);
    setVersionsOpen(true);
    void loadVersions();
  }

  async function updateFromFolder() {
    if (updating || !app.webApp || app.shared) return;
    setUpdating(true);
    report('');
    try {
      await flushSelections(effectiveChat.id);
      const { app: updated } = await api<{ app: { version: number } }>('webAppInstall', {
        room: app.room, id: app.webApp.id, appId: app.id, expectedVersion: app.version,
      });
      if (updated.version === app.version) {
        report('Already up to date.');
        return;
      }
      setMenuOpen(false);
      await sync();
    } catch (error) {
      if (current.current) report(error instanceof Error ? error.message : 'Could not update the app.');
    } finally {
      if (current.current) setUpdating(false);
    }
  }

  async function rollbackVersion(versionId: string) {
    setVersionsBusy(true);
    setVersionsErr('');
    try {
      const res = await api<{ app: { version: number } }>('vaultRollbackApp', {
        room: app.room,
        appId: app.id,
        versionId,
      });
      setVersionsOpen(false);
      report('Restored version v' + res.app.version);
      await sync();
    } catch (e) {
      if (current.current)
        setVersionsErr(e instanceof Error ? e.message : 'Could not restore version.');
    } finally {
      if (current.current) setVersionsBusy(false);
    }
  }

  async function changeSaveMode() {
    if (!cursor.leaf || worldBusy) return;
    setWorldBusy(true);
    setWorldErr('');
    try {
      await flushSelections(cursor.chat);
      await api('vaultSetBranchLinked', {
        ...appScope, ...cursor, branchLinked: !app.branchLinked,
      });
      if (current.current) setWorldOpen(false);
      await sync();
    } catch (e) {
      if (current.current) setWorldErr(e instanceof Error ? e.message : 'Could not change saves.');
    } finally {
      if (current.current) setWorldBusy(false);
    }
  }

  async function loadWorldSaves() {
    setWorldBusy(true);
    setWorldErr('');
    try {
      const res = await api<{ worldSaves: VaultWorldSave[] }>('vaultListWorldSaves', { room: app.room });
      if (current.current) setWorldSaves(res.worldSaves || []);
    } catch (e) {
      if (current.current) setWorldErr(e instanceof Error ? e.message : 'Could not load shared saves.');
    } finally {
      if (current.current) setWorldBusy(false);
    }
  }

  async function createAndLinkWorldSave() {
    const name = newWorldName.trim();
    if (!name || worldBusy) return;
    setWorldBusy(true);
    setWorldErr('');
    try {
      await flushSelections(cursor.chat);
      const created = await api<{ worldSave: VaultWorldSave }>('vaultCreateWorldSave', {
        room: app.room,
        name,
      });
      await api('vaultLinkWorldSave', {
        room: app.room,
        appId: app.id,
        worldSaveId: created.worldSave.id,
      });
      if (!current.current) return;
      setNewWorldName('');
      await sync();
      onReloadFrame();
      await loadWorldSaves();
      report('Linked shared save: ' + created.worldSave.name);
    } catch (e) {
      if (current.current) setWorldErr(e instanceof Error ? e.message : 'Could not create shared save.');
    } finally {
      if (current.current) setWorldBusy(false);
    }
  }

  async function shareWorldSaveWithRoom(worldSaveId: string, targetRoom: string) {
    if (!targetRoom || worldBusy) return;
    setWorldBusy(true);
    setWorldErr('');
    try {
      await api('vaultShareWorldSave', {
        room: app.room,
        worldSaveId,
        targetRoom,
      });
      if (!current.current) return;
      setShareTargets((prev) => ({ ...prev, [worldSaveId]: '' }));
      await loadWorldSaves();
      const targetName = rooms?.find((r) => r.id === targetRoom)?.name || 'room';
      report('Shared world save with ' + targetName + '.');
    } catch (e) {
      if (current.current) setWorldErr(e instanceof Error ? e.message : 'Could not share world save.');
    } finally {
      if (current.current) setWorldBusy(false);
    }
  }

  async function linkToWorldSave(worldSaveId: string | null) {
    if (worldBusy) return;
    setWorldBusy(true);
    setWorldErr('');
    try {
      await flushSelections(cursor.chat);
      await api('vaultLinkWorldSave', {
        room: app.room,
        appId: app.id,
        worldSaveId,
      });
      if (!current.current) return;
      await sync();
      onReloadFrame();
      await loadWorldSaves();
      report(worldSaveId ? 'Linked to shared save.' : 'Switched back to private save.');
    } catch (e) {
      if (current.current) setWorldErr(e instanceof Error ? e.message : 'Could not update shared save link.');
    } finally {
      if (current.current) setWorldBusy(false);
    }
  }

  async function forkApp(copyState: boolean) {
    if (forking) return;
    setForking(true);
    try {
      if (copyState) await flushSelections(effectiveChat.id);
      const res = await api<{ app: { id: string; title: string } }>('vaultForkApp', {
        ...copySource,
        copyState,
      });
      setForkOpen(false);
      setMenuOpen(false);
      report('Forked independent copy: ' + res.app.title);
      if (res.app?.id) setPendingLaunchId(res.app.id);
      await sync();
    } catch (e) {
      if (current.current) {
        report(e instanceof Error ? e.message : 'Could not fork app.');
        setForkOpen(false);
        setMenuOpen(false);
      }
    } finally {
      if (current.current) setForking(false);
    }
  }

  async function deleteApp() {
    if (deleting) return;
    setDeleting(true);
    try {
      await api('vaultDeleteApp', { room: app.room, appId: app.id });
      setMenuOpen(false);
      await sync();
      onDeleted?.(app.title);
    } catch (e) {
      if (current.current) {
        report(e instanceof Error ? e.message : 'Could not delete app.');
        setMenuOpen(false);
      }
    } finally {
      if (current.current) setDeleting(false);
    }
  }

  async function bindAppChat(opts: { create?: boolean; chat?: string }, thenOpen = false) {
    if (bindingChat) return;
    setBindingChat(true);
    report('');
    try {
      await flushSelections(effectiveChat.id);
      const res = await api<{ chatId: string | null }>('vaultBindChat', {
        room: app.room,
        appId: app.id,
        title: app.title,
        ...opts,
      });
      if (!current.current) return;
      await sync(res.chatId || undefined);
      if (res.chatId) {
        select({ chat: res.chatId, leaf: null, contextId: null });
        if (thenOpen) {
          setMenuOpen(false);
          setFullscreen(false);
          show(false);
          openChat(res.chatId);
        }
      }
    } catch (e) {
      if (current.current) report(e instanceof Error ? e.message : 'Could not switch app chat.');
    } finally {
      if (current.current) setBindingChat(false);
    }
  }

  async function openBoundChat() {
    setMenuOpen(false);
    setFullscreen(false);
    if (boundChat) {
      openChat(boundChat.id);
      return;
    }
    await bindAppChat({ create: true }, true);
  }

  async function authorize(send: boolean, overrideText?: string, overrideTarget?: typeof target, continuation?: object) {
    if (sendingRef.current || pending || active || !port) return;
    const textToSend = overrideText ?? draft;
    if (send && (!model || busy || !textToSend.trim())) return;
    sendingRef.current = true;
    wait(true);
    report('');
    try {
      // First send can bind the app to a fresh chat and replace its frame.
      // Finish the current turn's writes before changing that destination.
      await flushSelections(effectiveChat.id);
      if (!current.current) return;
      let chatId = effectiveChat.id;
      let sendLeaf: string | null = (overrideTarget ?? target).leaf;
      let sendContext: string | null = (overrideTarget ?? target).contextId;

      if (send) {
        if (!boundChat) {
          // Lazily start a dedicated blank chat (no greeting) for this app so gameplay stays separate from the maker chat.
          const bound = await api<{ chatId: string }>('vaultBindChat', {
            room: app.room,
            appId: app.id,
            create: true,
            title: app.title,
          });
          if (!current.current) return;
          chatId = bound.chatId;
          sendLeaf = null;
          sendContext = null;
        } else {
          chatId = boundChat.id;
          sendLeaf = boundChat.leaf || null;
          sendContext = boundChat.contextId ?? null;
        }
      } else {
        chatId = effectiveChat.id;
        sendLeaf = effectiveChat.leaf || null;
        sendContext = effectiveChat.contextId ?? null;
      }

      const issued = await api<Omit<Ticket, 'chat'>>(send ? 'vaultSend' : 'vaultFollow', {
        ...appScope,
        chat: chatId,
        leaf: sendLeaf,
        contextId: sendContext,
        ...(send ? { text: textToSend, profile } : {}),
      });
      if (!current.current) {
        revoke(issued.ticket);
        return;
      }
      draftEdited.current = false;
      edit('');
      show(false);
      port.postMessage({ type: 'status', status: 'shared' });
      onFollowing(issued.leaf);
      follow({ ...issued, chat: chatId, continuation });
      void sync(chatId).catch(() => {});
    } catch (error) {
      report((error as Error).message);
      port.postMessage({ type: 'status', status: 'error' });
    } finally {
      sendingRef.current = false;
      if (current.current) wait(false);
    }
  }
  authorizeRef.current = authorize;

  async function stop() {
    try {
      if (!active?.job) return;
      await api('stop', { job: active.job });
      await sync();
    } catch (error) {
      report((error as Error).message);
    }
  }

  if (links && port && !paused)
    return (
      <LinkPanel
        app={app}
        apps={apps}
        proposal={proposal}
        inbox={inbox}
        close={() => {
          showLinks(false);
          proposeEvent(undefined);
        }}
        launch={launch}
        sync={sync}
        ask={(text) => {
          showLinks(false);
          draftEdited.current = false;
          select(cursor);
          edit(text);
          report('');
          show(true);
        }}
      />
    );

  if (taskDraft !== undefined && port && !paused)
    return (
      <TaskPanel
        app={app}
        port={port}
        initial={taskDraft}
        choices={choices}
        preferred={preferred}
        connections={connections}
        close={() => openTask(undefined)}
        sync={sync}
      />
    );

  if (editOpen && !paused)
    return (
      <EditPanel key={app.version} issue={issue}
        app={app}
        choices={choices}
        preferred={preferred}
        connections={connections}
        close={() => {setEditOpen(false);dismissIssue()}}
        sync={() => sync()}
      />
    );

  if (versionsOpen)
    return (
      <section className="vaultChat vaultChatOverlay vaultVersions" aria-label="App versions">
        <div className="row">
          <button type="button" onClick={() => setVersionsOpen(false)}>
            Back to app
          </button>
          <strong>
            {app.title} · Versions (v{app.version})
          </strong>
        </div>
        {versionsErr && <small role="alert">{versionsErr}</small>}
        {versionsBusy && !versions.length ? (
          <small>Loading versions…</small>
        ) : !versions.length ? (
          <small>No version history recorded.</small>
        ) : (
          <div className="stack compact canvasVersionList">
            {versions.map((v) => (
              <div className="row canvasVersionRow" key={v.id}>
                <div className="stack compact canvasVersionMeta">
                  <span>
                    v{v.version} {v.current ? '(current) ' : ''}· {v.note || v.title}
                  </span>
                  <small>
                    {formatTime(v.createdAt)}{!app.webApp && ` · ${v.chars} chars`}
                    {v.fileCount ? ` · ${v.fileCount} ${v.fileCount === 1 ? 'file' : 'files'}` : ''}
                  </small>
                </div>
                <i />
                {!v.current && !app.shared && (
                  <button
                    type="button"
                    disabled={versionsBusy}
                    onClick={() => void rollbackVersion(v.id)}
                  >
                    Rollback
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    );

  if (worldOpen)
    return (
      <div className="vaultChat vaultChatOverlay" onClick={(e) => e.target === e.currentTarget && setWorldOpen(false)}>
        <section className="panel stack compact vaultMenuPanel">
          <div className="row">
            <strong>Save progress · {saveMode}</strong>
            <i />
            <button type="button" className="quiet" onClick={() => setWorldOpen(false)}>
              Close
            </button>
          </div>
          <div className="saveMode">
            {app.worldSaveId
              ? <p>“{app.worldSaveName}” is shared across linked apps and rooms. Changes here affect every participant.</p>
              : app.branchLinked
                ? <p>Progress follows each branch in <strong>{effectiveChat.title}</strong>. A new reply inherits its starting point.</p>
                : <p>All chats in this room use the same save. Switching branches keeps your progress.</p>}
            {app.shared
              ? <p>Only {homeRoomName || 'the original room'} can change how this app saves.</p>
              : !app.worldSaveId && <>
                {cursor.leaf ? <p>{app.branchLinked
                  ? 'Switching to one room save copies this point into the room. Other branches keep their saves for later.'
                  : <>Branch saves will start from this room save at the current point in <strong>{effectiveChat.title}</strong>. This replaces any older save at this point.</>}</p>
                  : <p>Send a message to start a branch first.</p>}
                <button type="button" disabled={worldBusy || !cursor.leaf || busy} onClick={() => void changeSaveMode()}>
                  {app.branchLinked ? 'Use one room save' : 'Save per branch'}
                </button>
              </>}
          </div>
          {!app.shared && (!app.branchLinked || app.worldSaveId) && <details className="sharedSaveOptions" open={!!app.worldSaveId}>
          <summary>Shared world saves</summary>
          <small>Link apps to the same progress. Your private save stays here when you switch.</small>
          {app.worldSaveId && (
            <button
              type="button"
              disabled={worldBusy}
              onClick={() => void linkToWorldSave(null)}
            >
              Unlink (return to private save)
            </button>
          )}
          <form
            className="row"
            style={{ gap: 6 }}
            onSubmit={(e) => {
              e.preventDefault();
              void createAndLinkWorldSave();
            }}
          >
            <input
              type="text"
              aria-label="New shared world save name"
              placeholder="New shared save name"
              maxLength={80}
              value={newWorldName}
              disabled={worldBusy}
              onChange={(e) => setNewWorldName(e.target.value)}
              style={{ flex: '1 1 0', minWidth: 0 }}
            />
            <button type="submit" disabled={worldBusy || !newWorldName.trim()}>
              Create & link
            </button>
          </form>
          {worldSaves && worldSaves.length > 0 && (
            <div className="stack compact">
              <small>Approved shared saves in this room</small>
              {worldSaves.map((ws) => {
                const roomName = (rid: string) => rooms?.find((r) => r.id === rid)?.name || rid.slice(0, 8);
                const shareableRooms = (rooms || []).filter((r) => !ws.rooms.includes(r.id));
                const pickedRoom = shareTargets[ws.id] || shareableRooms[0]?.id || '';
                return (
                  <div className="stack compact" key={ws.id} style={{ padding: '4px 0' }}>
                    <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                      <span style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>
                        {ws.name} <small>· rev {ws.revision} · {ws.linkedAppCount} apps</small>
                      </span>
                      <button
                        type="button"
                        disabled={worldBusy || app.worldSaveId === ws.id}
                        onClick={() => void linkToWorldSave(ws.id)}
                      >
                        {app.worldSaveId === ws.id ? 'Linked' : 'Link'}
                      </button>
                    </div>
                    <small>Participants: {ws.rooms.map(roomName).join(', ')}</small>
                    {shareableRooms.length > 0 && (
                      <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                        <select
                          aria-label={'Share ' + ws.name + ' with room'}
                          value={pickedRoom}
                          disabled={worldBusy}
                          onChange={(e) => setShareTargets((prev) => ({ ...prev, [ws.id]: e.target.value }))}
                          style={{ flex: '1 1 0', minWidth: 0 }}
                        >
                          {shareableRooms.map((r) => (
                            <option key={r.id} value={r.id}>{r.name}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={worldBusy || !pickedRoom}
                          onClick={() => void shareWorldSaveWithRoom(ws.id, pickedRoom)}
                        >
                          Share room
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          </details>}
          {worldErr && <small role="alert">{worldErr}</small>}
        </section>
      </div>
    );

  if (forkOpen)
    return (
      <div className="vaultChat vaultChatOverlay" onClick={(e) => e.target === e.currentTarget && setForkOpen(false)}>
        <section className="panel stack compact vaultMenuPanel">
          <div className="row">
            <strong>Fork independent copy</strong>
            <i />
            <button type="button" className="quiet" onClick={() => setForkOpen(false)}>
              Close
            </button>
          </div>
          <small>
            The copy will have its own code and private save in this room.
          </small>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" disabled={forking || (!!app.branchLinked && !cursor.leaf)} onClick={() => void forkApp(true)}>
              {forking ? 'Forking…' : 'Fork with current save'}
            </button>
            <button type="button" className="quiet" disabled={forking} onClick={() => void forkApp(false)}>
              Fork empty
            </button>
          </div>
        </section>
      </div>
    );

  if (menuOpen)
    return (
      <div
        className="vaultMenuBackdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setMenuOpen(false);
        }}
      >
        <section className="vaultChat vaultMenu" role="menu" aria-label={app.title + ' menu'}>
          <button
            type="button"
            role="menuitem"
            className="vaultMenuItem"
            onClick={() => {
              setMenuOpen(false);
              setFullscreen(!fullscreen);
            }}
          >
            <Icon name={fullscreen ? 'Minimize2' : 'Maximize'} size={14} />
            <span>{fullscreen ? 'Exit full screen' : 'Full screen'}</span>
          </button>
          {!paused && (
            <button
              type="button"
              role="menuitem"
              className="vaultMenuItem"
              onClick={() => {
                setMenuOpen(false);
                onUseDesktop();
              }}
            >
              <Icon name="Monitor" size={14} />
              <span>Use as desktop</span>
            </button>
          )}
          {app.shared && (
            <small className="vaultSharedBadge">
              Shared{homeRoomName ? ` · from ${homeRoomName}` : ''}
            </small>
          )}
          {!paused && !app.shared && app.webApp && (
            <button
              type="button"
              role="menuitem"
              className="vaultMenuItem"
              disabled={updating}
              onClick={() => void updateFromFolder()}
            >
              <Icon name="RefreshCw" size={14} />
              <span>{updating ? 'Updating…' : 'Update from folder'}</span>
            </button>
          )}
          {!paused && !app.shared && !app.webApp && (
            <button
              type="button"
              role="menuitem"
              className="vaultMenuItem"
              onClick={() => {
                setMenuOpen(false);
                setEditOpen(true);
              }}
            >
              <Icon name="Pencil" size={14} />
              <span>Edit app</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="vaultMenuItem"
            onClick={() => {
              setMenuOpen(false);
              setWorldErr('');
              setWorldOpen(true);
              if (!app.shared && (!app.branchLinked || app.worldSaveId)) void loadWorldSaves();
            }}
          >
            <Icon name={app.branchLinked ? 'GitBranch' : 'Layers'} size={14} />
            <span>Save progress</span>
            <small>{saveMode}</small>
          </button>
          {!app.shared && otherRooms.length > 0 && !shareOpen && (
            <button
              type="button"
              role="menuitem"
              className="vaultMenuItem"
              onClick={() => {
                setShareTarget(otherRooms[0]?.id || '');
                setShareCopyState(false);
                report('');
                setShareOpen(true);
              }}
            >
              <Icon name="ArrowRight" size={14} />
              <span>Share to room…</span>
            </button>
          )}
          {!app.shared && shareOpen && (
            <div className="vaultMenuConfirm">
              <small>Share “{app.title}” into another room with its own separate save:</small>
              <select
                aria-label="Target room"
                value={shareTarget}
                disabled={sharingApp}
                onChange={(e) => setShareTarget(e.target.value)}
              >
                {otherRooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <label className="row" style={{ gap: 6 }}>
                <input
                  type="checkbox"
                  checked={shareCopyState}
                  disabled={sharingApp}
                  onChange={(e) => setShareCopyState(e.target.checked)}
                />
                <small>Seed with current save state</small>
              </label>
              {message && <small role="alert">{message}</small>}
              <div className="row">
                <button
                  type="button"
                  className="primary"
                  disabled={sharingApp || !shareTarget}
                  onClick={async () => {
                    if (sharingApp || !shareTarget) return;
                    setSharingApp(true);
                    report('');
                    try {
                      if (shareCopyState) await flushSelections(effectiveChat.id);
                      await api('vaultShareApp', {
                        ...copySource,
                        targetRoom: shareTarget,
                        fromRoom: app.room,
                        copyState: shareCopyState,
                      });
                      setShareOpen(false);
                      setMenuOpen(false);
                      void sync().catch(() => {});
                    } catch (e) {
                      report(e instanceof Error ? e.message : 'Could not share app.');
                    } finally {
                      setSharingApp(false);
                    }
                  }}
                >
                  {sharingApp ? 'Sharing…' : 'Share app'}
                </button>
                <button type="button" disabled={sharingApp} onClick={() => setShareOpen(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {app.shared && !confirmUnshare && (
            <button
              type="button"
              role="menuitem"
              className="vaultMenuItem danger"
              disabled={unsharingApp}
              onClick={() => {
                report('');
                setConfirmUnshare(true);
              }}
            >
              <Icon name="X" size={14} />
              <span>Remove from this room</span>
            </button>
          )}
          {app.shared && confirmUnshare && (
            <div className="vaultMenuConfirm">
              <small>Remove “{app.title}” and its local save from this room? The home room keeps its own copy.</small>
              {message && <small role="alert">{message}</small>}
              <div className="row">
                <button
                  type="button"
                  className="danger"
                  disabled={unsharingApp}
                  onClick={async () => {
                    if (unsharingApp) return;
                    setUnsharingApp(true);
                    try {
                      await api('vaultUnshareApp', { appId: app.id, room: app.room });
                      setConfirmUnshare(false);
                      setMenuOpen(false);
                      onRemoved ? onRemoved(app.title) : onDeleted?.(app.title);
                      void sync().catch(() => {});
                    } catch (e) {
                      report(e instanceof Error ? e.message : 'Could not remove shared app from room.');
                    } finally {
                      setUnsharingApp(false);
                    }
                  }}
                >
                  {unsharingApp ? 'Removing…' : 'Confirm remove'}
                </button>
                <button type="button" disabled={unsharingApp} onClick={() => setConfirmUnshare(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {message && !shareOpen && !confirmUnshare && <small role="alert">{message}</small>}
          <hr className="vaultMenuDivider" />
          {!paused && port && (
            <>
              <button
                type="button"
                role="menuitem"
                className="vaultMenuItem"
                disabled={bindingChat}
                onClick={() => void openBoundChat()}
              >
                <Icon name="ExternalLink" size={14} />
                <span>Open app chat</span>
                {boundChat && <small>{boundChat.title.slice(0, 14)}</small>}
              </button>
              <button
                type="button"
                role="menuitem"
                className="vaultMenuItem"
                disabled={pending}
                onClick={() => {
                  setMenuOpen(false);
                  draftEdited.current = false;
                  select(cursor);
                  edit('');
                  report('');
                  show(true);
                }}
              >
                <Icon name="MessageCircle" size={14} />
                <span>Share a reply</span>
                {active && <small>Live</small>}
              </button>
              {active && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="vaultMenuItem"
                    onClick={() => {
                      setMenuOpen(false);
                      follow(undefined);
                      port.postMessage({ type: 'status', status: 'dismissed' });
                    }}
                  >
                    <Icon name="X" size={14} />
                    <span>End sharing</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="vaultMenuItem danger"
                    onClick={() => {
                      setMenuOpen(false);
                      void stop();
                    }}
                  >
                    <Icon name="Square" size={14} />
                    <span>Stop reply</span>
                  </button>
                </>
              )}
              <button
                type="button"
                role="menuitem"
                className={'vaultMenuItem' + (proposal ? ' primary' : '')}
                onClick={() => {
                  setMenuOpen(false);
                  showLinks(true);
                }}
              >
                <Icon name="ArrowUpRight" size={14} />
                <span>
                  {proposal
                    ? 'Review event'
                    : inbox.error
                      ? 'Retry links'
                      : app.linkCount
                        ? 'Links (' + app.linkCount + ')'
                        : 'Links'}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="vaultMenuItem"
                onClick={() => {
                  setMenuOpen(false);
                  openTask('');
                }}
              >
                <Icon name="Sparkles" size={14} />
                <span>
                  {taskBusy
                    ? app.task?.status === 'queued'
                      ? 'Task queued'
                      : 'Task running'
                    : 'Model task'}
                </span>
              </button>
              <hr className="vaultMenuDivider" />
            </>
          )}
          <button
            type="button"
            role="menuitem"
            className="vaultMenuItem"
            onClick={showVersions}
          >
            <Icon name="RotateCcw" size={14} />
            <span>Versions</span>
            {app.webApp
              ? <small style={{ maxWidth: '50%', whiteSpace: 'normal' }}>{app.webApp.version}</small>
              : <small>v{app.version}</small>}
          </button>
          {!app.webApp && (
            <a
              role="menuitem"
              className="button vaultMenuItem"
              download
              href={'/api/vault-download?id=' + encodeURIComponent(app.id)}
              onClick={() => setMenuOpen(false)}
            >
              <Icon name="Download" size={14} />
              <span>Download app</span>
              <small>Code only</small>
            </a>
          )}
          <button
            type="button"
            role="menuitem"
            className="vaultMenuItem"
            disabled={forking}
            onClick={() => {
              setMenuOpen(false);
              setForkOpen(true);
            }}
          >
            <Icon name="GitBranch" size={14} />
            <span>{forking ? 'Forking…' : 'Fork independent copy'}</span>
            {app.forkedFrom && <small>Fork</small>}
          </button>
          {!app.shared && (
            <button
              type="button"
              role="menuitem"
              className="vaultMenuItem danger"
              disabled={deleting}
              onClick={() => void deleteApp()}
            >
              <Icon name="Trash2" size={14} />
              <span>{deleting ? 'Deleting…' : 'Delete app'}</span>
            </button>
          )}
        </section>
      </div>
    );

  if (review && !paused && port)
    return (
      <div className="vaultChat vaultChatOverlay">
        <div className="row appActions">
          <button
            disabled={pending}
            aria-expanded="true"
            onClick={() => {
              draftEdited.current = false;
              select(cursor);
              show(false);
              edit('');
              report('');
              port.postMessage({ type: 'status', status: 'dismissed' });
            }}
          >
            <Icon name="X" size={14} />
            Cancel
          </button>
          <span role="status">
            {message || (active ? 'Sharing reply' : boundChat ? boundChat.title : 'Dedicated app chat')}
          </span>
          {active && (
            <>
              <i />
              <button
                onClick={() => {
                  follow(undefined);
                  show(false);
                  port.postMessage({ type: 'status', status: 'dismissed' });
                }}
              >
                End sharing
              </button>
              <button onClick={() => void stop()}>Stop</button>
            </>
          )}
        </div>
        {!active && (
          <>
            <div className="row vaultChatPicker">
              <select
                aria-label="Bound app chat"
                disabled={bindingChat || pending}
                value={boundChat?.id || ''}
                onChange={(e) => {
                  void bindAppChat(e.target.value ? { chat: e.target.value } : {});
                }}
              >
                <option value="">{boundChat ? 'Unlink from this chat' : 'New blank chat on first send'}</option>
                {roomChats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={bindingChat || pending}
                onClick={() => void bindAppChat({ create: true })}
              >
                New blank chat
              </button>
              {boundChat && (
                <button
                  type="button"
                  onClick={() => {
                    show(false);
                    setFullscreen(false);
                    openChat(boundChat.id);
                  }}
                >
                  Open chat
                </button>
              )}
            </div>
            {stale ? (
              <div role="alert">Chat changed. Cancel and review again.</div>
            ) : (
              <>
                <textarea
                  aria-label="Message from app"
                  rows={2}
                  maxLength={8000}
                  value={draft}
                  disabled={pending}
                  placeholder="Write a message or share the current reply"
                  onChange={(e) => {
                    draftEdited.current = true;
                    edit(e.target.value);
                  }}
                />
                <div className="row">
                  <span>{model || 'Select a model in chat'}</span>
                  {draft.trim() ? (
                    <button
                      className="primary"
                      disabled={!model || busy || pending}
                      onClick={() => void authorize(true)}
                    >
                      Send &amp; share reply
                    </button>
                  ) : (
                    <button disabled={!canFollow || pending} onClick={() => void authorize(false)}>
                      Share current reply
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>
    );

  if (issue && !paused && !app.shared)
    return <div className="vaultChat vaultChatOverlay vaultFault">
      <div className="row">
        <span role="alert">{issue==='resource'?'A script could not load.':'An app script stopped.'}</span>
        {app.webApp
          ? <button onClick={showVersions}>Versions</button>
          : <button onClick={()=>setEditOpen(true)}>Repair app</button>}
        <Btn label="Dismiss report" icon="X" size={14} run={dismissIssue}/>
      </div>
    </div>;

  if (message)
    return (
      <div className="vaultChat vaultChatOverlay vaultStatusToast">
        <div className="row">
          <span role="status">{message}</span>
          <i />
          <Btn label="Dismiss status" icon="X" size={13} run={() => report('')} />
        </div>
      </div>
    );

  if (fullscreen)
    return (
      <div className="vaultFsBar">
        <Btn
          label="App menu"
          icon="Menu"
          size={14}
          cls={'vaultFsBtn' + (hasAlert ? ' hasAlert' : '')}
          run={() => setMenuOpen(true)}
        />
        <SceneDialogueButton/>
        <Btn
          label="Exit full screen"
          icon="Minimize2"
          size={14}
          cls="vaultFsBtn"
          run={() => setFullscreen(false)}
        />
      </div>
    );

  return null;
}
