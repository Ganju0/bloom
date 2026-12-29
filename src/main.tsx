import { withChatFiles } from '../server/chat-files.mjs';
import { useInitiative, type Trigger } from './initiative';
import { flushInteraction, updateDesktop, noteWindowUse, snapshotWorkspace, acceptWorkspace } from './live-frame';
import { pausedBuiltins as pausedApps } from '../server/app-tools.mjs';
import { SystemReadings, GpuLabel } from './system-readings';
import { hydratePage, mergeHydrated, rememberThread } from './thread-cache';
import { createChatStreams } from './chat-stream';
import { DeviceChecks } from './device-checks';
import { finishDevice, recordDevice, signalDevice } from './device-probe';
import { completeRecording } from './device-reports';
import { visibleReply } from './history';
import { Files, Notes, useNoteDrafts } from './files';
import { Lorebooks } from './books';
import {
  Compare,
  modelRef,
  type CompareDraftEntry,
  type CompareTarget,
} from './compare';
import { useChatTheme, useChatTextSize } from './chat-theme';
import { useBranchThinking, thinkingOf, withSavedThinking } from './branch-thinking';
import { useCustomTuning } from './custom-tuning';
import { useModelFavorites } from './model-favorites';
import { draftKey, useDrafts, imageData } from './drafts';
import { readBranch, selection, useReplyPreview } from './reply-preview';
import { ProjectPlan } from './plan';
import { listen, withCheckpoint, type Checkpoint, type Presentation } from './events';
import { useChatWindows } from './desktop';
import { cycleWindowFocus, gridRects, normalizeWindowArrangement, serializeWindowArrangement, shouldPersistWindowArrangement, canvasWindowId, isCanvasWindowId, canvasTurnFromWindowId, titleOfHtml } from './desktop-layout.mjs';
import { Theme, Wallpaper, type Chrome, type ScopeInfo } from './theme';
import { useBlossom } from './blossom';
import { themeLibrary } from '../server/theme-library.mjs';
import { materialReset } from '../server/desktop-surfaces.mjs';
import { compileThemeCSS } from '../server/theme-css.mjs';
import { resolveDesktopAppearance, surfaceMaterial, materialTone, surfaceVars, paperColor } from './desktop-appearance.mjs';
import { mergeThemes } from '../server/desktop-surfaces.mjs';
import { DecorationFrame } from './decoration-frame';
import { useEffect, useLayoutEffect, useState, useRef, useMemo, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import { availableFields } from '../server/providers.mjs';
import {
  api,
  appList as builtins,
  art,
  ids as builtinIds,
  lookDefaults,
  profile,
  tuningFor,
  modelChoices,
  usePref,
  type AppId,
  type Data,
  type DesktopPresentation,
  type SavedWindowRect,
  type DesktopScope,
  type Comparison,
  type ModelChoice,
  type ComfyStudioDraft,
  type LlamaSwapSummary,
  type Thread, type Turn,
  type Action,
  type Tuning,
  type Look,
} from './api';
import { Appearance, Characters, History, Models, Monitor, ModelList } from './apps';
import { MediaStudio } from './media';
import { RoomStage } from './stage';
import { LlamaSwapApp } from './llamaswap';
import { Agents } from './agents';
import { Ovis } from './ovis';
import { PiAgent, PiTaskStrip, type PiTask } from './pi-agent';
import { ChatPane, Canvas, type Sheet } from './chat';
import { StandaloneApp } from './vault-chat';
import { SceneDialogue } from './scene-dialogue';
import { CanvasFullscreenControls, canvasOnPath, flushSelections } from './canvas';
import { ModelLineup, type Placement, type PresentationMode } from './presentation';
import { Badge, Btn, Icon, Pop, Window, type Rect, type Win } from './ui';
import { useGlass } from './glass';
import { Settings, uiDefaults, uiScaleRange, LinkRow, Switch, Pages } from './menus';
import { Samplers } from './samplers';
import { PopupAssistant } from './popup-assistant';
import { followViewport, isPhoneViewport } from './viewport';
import { canCaptureScreen, captureScreenToFiles, uploadScreenshotBlob } from './screenshot';
import { chatFontFamily, customFontCss, type CustomFont } from './fonts';
import './fonts.css';
import './style.css';
import './menus.css';
import './bloom-b.css';
import './apps-b.css';
import './materials.css';
import './launcher.css';
import './paper.css';
import './themes-app.css';
import './owner.css';
import { needsLogin, OwnerLogin } from './owner';

// Preserve pin choices and keep search order identical to the visible launcher.
const everyday:AppId[]=['rooms','chats','notes','files','canvas','media','lorebooks','themes'];
const categories = ['Workspace', 'Room apps', 'System tools'];
const launcherGroup=(id:AppId)=>everyday.includes(id)?0:id.startsWith('vault-')?1:2;

type FolderApp = { id: string; name?: string; version?: string; description?: string; error?: string };

function TaskbarClock() {
  const [time, setTime] = useState(() => new Date());
  useEffect(() => {
    const tick = setInterval(() => setTime(new Date()), 15000);
    return () => clearInterval(tick);
  }, []);
  return <time>{time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>;
}

function Bloom() {
  const [streams] = useState(createChatStreams);
  const noteDrafts = useNoteDrafts();
  const [data, setData] = useState<Data>(),
    [threads, setThreads] = useState<Record<string, Thread>>({});
  const [roomId, setRoom] = usePref('room', '');
  const [chosen, setChosen] = usePref<Record<string, string>>('active', {});
  const [opened, setOpened] = usePref<Record<string, string[]>>('tabs', {});
  const [model, setModel] = usePref('model', '');
  const [regenCounts, setRegenCounts] = usePref<Record<string, number>>('regenCounts', {});
  const [lineups, setLineups] = usePref<Record<string, string[]>>('lineups', {});
  const [followLoaded, setFollowLoaded] = usePref('followLoadedModel', true);
  const [requestedDraft, setRequestedDraft] = useState<ComfyStudioDraft>();
  const [profiles, setProfiles] = usePref<Record<string, Tuning>>('tuning', {});
  const [surfaces, saveSurfaces] = usePref<Record<string, Chrome>>('surfaces', {});
  const [looks, setLooks] = usePref<Record<string, Look>>('appearance', {});
  const [originals, setOriginals] = usePref<Record<string, boolean>>('openbloom', {});
  const [appearanceScope, setAppearanceScope] = useState<DesktopScope>('chat');
  const [themeScope, setThemeScope] = useState<DesktopScope>('room');
  const [wallScope, setWallScope] = useState<DesktopScope>('room');
  const [optimisticAppear, setOptimisticAppear] = useState<
    Record<string, { look?: Partial<Look>; theme?: Partial<Chrome> }>
  >({});
  const appearQueue = useRef(new Map<string, Promise<void>>());
  const appearPending = useRef(new Map<string, number>());
  const appearRev = useRef(new Map<string, string>());
  const [savedPrefs, setPrefs] = usePref('ui', uiDefaults);
  const prefs = {
    ...uiDefaults,
    ...savedPrefs,
    uiScale: Math.min(uiScaleRange.max, Math.max(uiScaleRange.min, Number(savedPrefs?.uiScale) || uiDefaults.uiScale)),
    iosInputs: typeof savedPrefs?.iosInputs === 'boolean' ? savedPrefs.iosInputs : uiDefaults.iosInputs,
  };
  const [hiddenApps] = usePref<Record<string, AppId[]>>('hiddenApps', {});
  type SavedArrangement = {
    wins: Win[];
    chatFrames?: (Rect | null)[];
    chatOpen?: boolean;
  };
  const [arrangements, setArrangements] = usePref<Record<string, SavedArrangement>>(
    'windowArrangements',
    {},
  );
  const [layoutRoom, setLayoutRoom] = useState('');
  const [savedPins, pin] = usePref<AppId[]>('pins', [
    'rooms',
    'models',
    'chats',
    'canvas',
    'notes',
    'agents',
  ]);
  const pins = builtinIds.includes('ovis') ? savedPins :
    [...new Set(savedPins.map(id => id === 'ovis' ? 'agents' : id))];
  const [preferredWidth, setPreferredWidth] = usePref('width', 452);
  const maxDockWidth = Math.max(326, innerWidth >= 676 ? innerWidth - 350 : innerWidth - 24);
  const width = Math.min(maxDockWidth, Math.max(326, preferredWidth));
  const [dock, setDock] = usePref<'left'|'right'>('b.dock', 'left');
  const [reader, setReader] = usePref<'chat'|'studio'>('b.reader', 'chat');
  const [roomViews, setRoomViews] = usePref<Record<string, PresentationMode>>('b.roomViews', {});
  const [secondaryReader,setSecondaryReader] = useState<'chat'|'studio'>('chat');
  const [sceneOwner, setSceneOwner] = useState('');
  const sceneDialogue = useMemo(()=>({owner:sceneOwner,set:setSceneOwner}),[sceneOwner]);
  const [front,setFront] = useState(false);
  const [appQuery,setAppQuery] = useState('');
  const [folderApps, setFolderApps] = useState<FolderApp[]>([]);
  const [folderScan, scanFolders] = useState(0);
  const [installing, setInstalling] = useState<{ id: string; visit: number; appId?: string }>();

  const [sheet, setSheet] = usePref<Sheet>('sheet', 'full');
  const [sheetHeight, setSheetHeight] = useState<string | null>(null);
  const [split, setSplit] = useState('');
  const [splitLeaf, setSplitLeaf] = useState('');
  const [splitThread, setSplitThread] = useState<Thread>();
  const splitRead = useRef(0);
  const splitReply = useRef<{ chat: string; leaf: string; parent?: string; comparison?: string } | undefined>(undefined);
  const [lastSheet, setLastSheet] = usePref<'full' | 'compact'>('lastSheet', sheet === 'compact' ? 'compact' : 'full');
  const [chatMode, setChatMode] = useState<'full' | 'compact' | 'hidden'>(() =>
    sheet === 'compact' ? 'compact' : 'full',
  );
  const lastChatModeRef = useRef<'full' | 'compact'>(sheet === 'compact' ? 'compact' : 'full');
  if (chatMode === 'full' || chatMode === 'compact') lastChatModeRef.current = chatMode;
  const lastSheetRef = useRef<'full' | 'compact'>(sheet === 'compact' ? 'compact' : lastSheet);
  if (sheet === 'full' || sheet === 'compact') lastSheetRef.current = sheet;
  const showSheet = () => setSheet(lastSheetRef.current);
  const setCompactMode = (next: boolean) => {
    const mode = next ? 'compact' : 'full';
    lastSheetRef.current = mode;
    lastChatModeRef.current = mode;
    setLastSheet(mode);
    setChatMode(mode);
    setSheetHeight(null);
    setSheet(mode);
  };
  const chatOpen = chatMode !== 'hidden';
  const setChatOpen = (next: boolean) =>
    setChatMode((m) => (next ? (m === 'hidden' ? lastChatModeRef.current : m) : 'hidden'));
  const [askOpen, setAskOpen] = useState(false);
  const [summaryRequestSeq, setSummaryRequestSeq] = useState(0);
  const [mobile, setMobile] = useState(() => isPhoneViewport());
  const [, setViewportSize] = useState(() => innerWidth + 'x' + innerHeight);
  const [allWindows, windows] = useState<Win[]>([]);
  const [recording, setRecording] = useState(false);
  const stopRecording = () => {
    if (!recording) return;
    completeRecording(finishDevice());
    setRecording(false);
  };
  useEffect(() => {
    if (!recording) return;
    window.addEventListener('pagehide',stopRecording);
    return () => window.removeEventListener('pagehide',stopRecording);
  },[recording]);
  const [piTask, setPiTask] = useState<PiTask | null>(null);
  const [appMenus, setAppMenus] = useState<Record<string, boolean>>({});
  const [appAlerts, setAppAlerts] = useState<Record<string, boolean>>({});
  const [pop, popup] = useState(''),
    [compareSeed, setCompareSeed] = useState<CompareTarget['seed']>(),
    [error, alert] = useState(''),
    [canvas, setCanvas] = useState('');
  const appViewer = useRef<{app:AppId;leaf:string} | null>(null);
  const shotInput = useRef<HTMLInputElement>(null);
  const [shooting, setShooting] = useState(false);
  const [toast, notify] = useState<{ id?: string; app?: AppId; text: string }>();
  const [swapSummary, setSwapSummary] = useState<LlamaSwapSummary>({
    configured: false,
    connections: [],
  });
  const [swapTab, setSwapTab] = useState({ page: 0, seq: 0, connection: '' });
  const jobStartedAt = useRef(new Map<string, number>());
  const activeJob = useRef(false);
  const mobileReturnToChat = useRef<string | null>(null);
  const [canvasOriginMeta, setCanvasOriginMeta] = usePref<
    Record<string, { chatId: string; leaf?: string; title?: string }>
  >('canvasOrigins', {});
  const [canvasOriginThreads, setCanvasOriginThreads] = useState<Record<string, Thread>>({});
  const [ovisQuota, setOvisQuota] = useState<string | null>(null);
  const [mediaHeader, setMediaHeader] = useState<HTMLSpanElement | null>(null);
  const [online, connected] = useState(true);
  const room = data?.rooms.find((r) => r.id === roomId) || data?.rooms[0];
  const vault = useMemo(() => new Map((room?.vaultApps || []).map(app =>
    [`vault-${app.id}` as AppId, app])), [room?.vaultApps]);
  // This is a local placement, independent of the room wallpaper and the app's saved data.
  const [desktopApps, setDesktopApps] = usePref<Record<string, AppId>>('b.desktopApps', {});
  const selectedDesktop = room && desktopApps[room.id];
  const desktopApp = selectedDesktop && vault.has(selectedDesktop) ? selectedDesktop : undefined;
  useEffect(() => {
    if (room && selectedDesktop && !desktopApp) {
      setDesktopApps(prev => {
        const next = { ...prev };
        delete next[room.id];
        return next;
      });
    }
  }, [room?.id, selectedDesktop, desktopApp]);
  const ids: AppId[] = [...builtinIds, ...vault.keys()];
  const installed = (id: AppId) =>
    builtinIds.includes(id as keyof typeof builtins) || vault.has(id) || isCanvasWindowId(id);
  const resolveCanvasThread = (winId: AppId, turnId: string): Thread | undefined => {
    const origin = canvasOriginMeta[winId];
    const snap = canvasOriginThreads[winId];
    const hasHydratedTurn = (t?: Thread) =>
      !!t?.turns.some((x) => x.id === turnId && !!x.content);
    if (
      origin?.leaf &&
      origin.chatId === other &&
      origin.leaf === splitLeaf &&
      hasHydratedTurn(splitThread)
    ) {
      return splitThread;
    }
    if (origin) {
      const live = threads[origin.chatId];
      // Keep the window in its original chat. Within that chat use the
      // selected path, including a fork of this exact document.
      if (live) return live;
      if (hasHydratedTurn(snap)) return snap;
    }
    if (hasHydratedTurn(splitThread)) return splitThread;
    for (const t of Object.values(threads)) {
      if (hasHydratedTurn(t)) return t;
    }
    if (snap?.turns.some((x) => x.id === turnId)) return snap;
    if (splitThread?.turns.some((x) => x.id === turnId)) return splitThread;
    for (const t of Object.values(threads)) {
      if (t?.turns.some((x) => x.id === turnId)) return t;
    }
    return snap || (origin ? threads[origin.chatId] : undefined);
  };
  const appTitle = (id: AppId) => {
    const v = vault.get(id);
    if (v) return v.shared ? `${v.title} · Shared` : v.title;
    if (isCanvasWindowId(id)) {
      const turnId = canvasTurnFromWindowId(id);
      const origin = canvasOriginMeta[id];
      const originThread = resolveCanvasThread(id, turnId);
      const originHit = originThread && canvasOnPath(originThread,turnId);
      if (originHit) return titleOfHtml(originHit.content, origin?.title || 'Canvas');
      if (origin?.title) return origin.title;
      return 'Canvas';
    }
    return builtins[id as keyof typeof builtins][0];
  };
  const installedWindows = allWindows.filter(w => installed(w.id) && (!isCanvasWindowId(w.id) ||
    !canvasOriginMeta[w.id]?.chatId || data?.chats.some(c=>c.id===canvasOriginMeta[w.id].chatId)));
  useEffect(() => {
    if (room && installedWindows.length !== allWindows.length)
      windows(installedWindows);
  }, [vault, allWindows, data?.chats]);
  // Keep the same keyed Window mounted. Its ordinary rectangle remains available
  // for restore, with a slot for phones that don't load a desktop arrangement.
  const wins = desktopApp
    ? installedWindows.map(w => w.id === desktopApp ? { ...w, hidden: true, fullscreen: false } : w)
    : installedWindows;
  if (desktopApp && !wins.some(w => w.id === desktopApp))
    wins.push({ id: desktopApp, hidden: true, rect: { x: 20, y: 20, w: 640, h: 540 } });
  useEffect(() => {
    for (const w of wins) {
      if (!isCanvasWindowId(w.id)) continue;
      const cid = canvasOriginMeta[w.id]?.chatId;
      if (cid && !threads[cid] && data?.chats.some(c=>c.id===cid)) void load(cid);
    }
  }, [wins, canvasOriginMeta, threads]);
  const chats = data?.chats.filter((c) => c.room === room?.id) || [];
  const chat = chats.find((c) => c.id === chosen[room?.id || '']) || chats[0];
  const id = chat?.id,
    other = chats.find((c) => c.id === split && (c.id !== id || !!splitLeaf))?.id;
  activeJob.current = (data?.jobs || []).some(
    (job) => job.status === 'running' && ((!!id && job.chat === id) || (!!other && job.chat === other)),
  );
  const drafts = useDrafts(threads[id], other && other !== id ? threads[other] : undefined);
  const desktop = useChatWindows(!!other, width, dock, setDock, setPreferredWidth, maxDockWidth);
  useEffect(() => {
    if (pop === 'apps') scanFolders(n => n + 1);
    else setAppQuery('');
  }, [pop]);
  useEffect(() => {
    const request = new AbortController();
    void api<{ apps: FolderApp[] }>('webApps', undefined, request.signal)
      .then(({ apps }) => { if (!request.signal.aborted) setFolderApps(apps); })
      .catch(() => {
        if (!request.signal.aborted && folderScan) alert('Could not read Web App folders.');
      });
    return () => request.abort();
  }, [folderScan]);
  const forceOpenChatRef = useRef<string | null>(null);
  const suppressedSnapRef = useRef<{ chatId: string; sig: string } | null>(null);
  const pendingSplitExitRef = useRef(false);
  const roomLayoutKey = room?.id ? 'room:' + room.id : '';
  const navIntentTokenRef = useRef(0);
  const roomVisitEpochRef = useRef(0);
  const localCursorInvalidationRef = useRef(0);
  const localCursorNextSeqRef = useRef(0);
  const localCursorAcceptedSeqRef = useRef(0);
  const lastEffectiveRoomRef = useRef<string | undefined>(room?.id);
  if (room?.id && lastEffectiveRoomRef.current && room.id !== lastEffectiveRoomRef.current) {
    ++roomVisitEpochRef.current;
  }
  if (room?.id) lastEffectiveRoomRef.current = room.id;
  const wasSplitRef = useRef(false);
  const wasMobileRef = useRef(mobile);
  const splitBaselineRef = useRef<Map<string, string>>(new Map());
  const splitEditedWinsRef = useRef<Set<string>>(new Set());

  const isFiniteRect = (r: unknown): r is { x: number; y: number; w: number; h: number } =>
    !!r &&
    typeof r === 'object' &&
    !Array.isArray(r) &&
    typeof (r as { x?: unknown }).x === 'number' &&
    typeof (r as { y?: unknown }).y === 'number' &&
    typeof (r as { w?: unknown }).w === 'number' &&
    typeof (r as { h?: unknown }).h === 'number' &&
    Number.isFinite((r as { x: number }).x) &&
    Number.isFinite((r as { y: number }).y) &&
    Number.isFinite((r as { w: number }).w) &&
    Number.isFinite((r as { h: number }).h);

  const winGeomKey = (w: { rect: unknown; restore?: unknown; maximized?: boolean }) =>
    JSON.stringify({ rect: w.rect, maximized:w.maximized, restore: isFiniteRect(w.restore) ? w.restore : null });

  const seedSplitBaseline = (winList: Array<{ id: string; rect: unknown; restore?: unknown }>) => {
    splitBaselineRef.current.clear();
    splitEditedWinsRef.current.clear();
    for (const w of winList) {
      splitBaselineRef.current.set(w.id, winGeomKey(w));
    }
  };

  const readSavedArrangement = (
    map: unknown,
    key: string,
  ): SavedArrangement | undefined => {
    if (!key || !map || typeof map !== 'object' || Array.isArray(map)) return undefined;
    const entry = (map as Record<string, unknown>)[key];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return undefined;
    return entry as SavedArrangement;
  };

  useEffect(() => {
    if (!other) {
      if (split && data && room) {
        exitSplit(true);
        return;
      }
      wasSplitRef.current = false;
      splitBaselineRef.current.clear();
      splitEditedWinsRef.current.clear();
    }
  }, [other, id, split, data, room?.id]);

  // Window instances and geometry belong to the room on this device. Read
  // the active chat's legacy snapshot once, when entering an unmigrated room.
  useEffect(() => {
    if (!data || !room || !id || !roomLayoutKey || layoutRoom === roomLayoutKey) return;
    setLayoutRoom(roomLayoutKey);
    // A phone can briefly cross the desktop breakpoint while rotating or
    // resizing. Keep its mounted editor and leave desktop storage alone.
    if (mobile) return;
    pendingSplitExitRef.current = false;
    const savedRoom = readSavedArrangement(arrangements, roomLayoutKey);
    const legacy = !savedRoom && readSavedArrangement(arrangements, id);
    const saved = savedRoom || legacy;
    if (!savedRoom && chats.some(c => Object.hasOwn(arrangements,c.id))) {
      const initial = saved || { wins: [], chatOpen: true };
      setArrangements(prev => ({ ...prev, [roomLayoutKey]: initial }));
    }
    if (saved) {
      const forced = forceOpenChatRef.current === id;
      const nextChatOpen =
        other || forced ? true : typeof saved.chatOpen === 'boolean' ? saved.chatOpen : true;
      if (forced) forceOpenChatRef.current = null;
      const restoreRight = nextChatOpen && !saved.chatFrames?.[0] ? width + 24 + (other ? 376 : 0) : 0;
      const restoreWide = innerWidth - restoreRight > 325 ? innerWidth - restoreRight : innerWidth;
      const normalized = normalizeWindowArrangement(saved, ids, innerWidth, innerHeight, restoreWide);
      const nextWins = normalized.wins as Win[];
      const nextFrames = other ? [] : normalized.chatFrames.slice(0, 1);
      suppressedSnapRef.current = {
        chatId: id,
        sig: JSON.stringify(serializeWindowArrangement(nextWins, nextFrames, nextChatOpen)),
      };
      if (other) {
        wasSplitRef.current = true;
        seedSplitBaseline(nextWins);
      } else {
        wasSplitRef.current = false;
        splitBaselineRef.current.clear();
        splitEditedWinsRef.current.clear();
      }
      windows(nextWins);
      desktop.restore(normalized.chatFrames);
      setChatOpen(nextChatOpen);
    } else {
      if (forceOpenChatRef.current === id) forceOpenChatRef.current = null;
      const initialWins: Win[] = [];
      suppressedSnapRef.current = {
        chatId: id,
        sig: JSON.stringify(serializeWindowArrangement(initialWins, [], true)),
      };
      if (other) {
        wasSplitRef.current = true;
        seedSplitBaseline(initialWins);
      } else {
        wasSplitRef.current = false;
        splitBaselineRef.current.clear();
        splitEditedWinsRef.current.clear();
      }
      windows(initialWins);
      desktop.reset();
      setChatOpen(true);
    }
  }, [data, room?.id, id, layoutRoom, roomLayoutKey, other, mobile]);

  // Do not persist phone geometry or overwrite the layout during a room change.
  useEffect(() => {
    const wasMobile = wasMobileRef.current;
    wasMobileRef.current = mobile;
    if (!shouldPersistWindowArrangement({ mobile, wasMobile, roomKey: roomLayoutKey, loadedRoom: layoutRoom })) return;
    if (pendingSplitExitRef.current) {
      pendingSplitExitRef.current = false;
      return;
    }
    const framesToSave = other ? [] : desktop.frames.slice(0, 1);
    const snap = serializeWindowArrangement(wins, framesToSave, chatOpen);
    if (suppressedSnapRef.current) {
      const sup = suppressedSnapRef.current;
      suppressedSnapRef.current = null;
      if (sup.chatId === id && sup.sig === JSON.stringify(snap)) return;
    }
    let editedIds: Set<string> = new Set();
    if (other) {
      if (!wasSplitRef.current) {
        wasSplitRef.current = true;
        seedSplitBaseline(snap.wins as Win[]);
      } else {
        for (const w of snap.wins as Win[]) {
          const key = winGeomKey(w);
          if (!splitBaselineRef.current.has(w.id)) {
            splitBaselineRef.current.set(w.id, key);
            splitEditedWinsRef.current.add(w.id);
          } else if (splitBaselineRef.current.get(w.id) !== key) {
            splitEditedWinsRef.current.add(w.id);
          }
        }
      }
      editedIds = new Set(splitEditedWinsRef.current);
    } else {
      wasSplitRef.current = false;
      splitBaselineRef.current.clear();
      splitEditedWinsRef.current.clear();
    }
    setArrangements((prev) => {
      const base: Record<string, SavedArrangement> =
        prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {};
      const prevSnap = readSavedArrangement(base, roomLayoutKey);
      let mergedWins = snap.wins as Win[];
      if (other && prevSnap && Array.isArray(prevSnap.wins) && prevSnap.wins.length) {
        const prevCanonical = new Map<string, Win>();
        for (const item of prevSnap.wins) {
          if (item && typeof item === 'object' && typeof item.id === 'string' && isFiniteRect(item.rect)) {
            prevCanonical.set(item.id, item as Win);
          }
        }
        mergedWins = mergedWins.map((w) => {
          const canon = prevCanonical.get(w.id);
          if (!canon || editedIds.has(w.id)) return w;
          const { restore: _dropRestore, maximized: _dropMax, ...restWin } = w;
          return {
            ...restWin,
            rect: canon.rect,
            ...(canon.maximized ? { maximized: true } : {}),
            ...(isFiniteRect(canon.restore) ? { restore: canon.restore } : {}),
          };
        });
      }
      const prevChatOpen = typeof prevSnap?.chatOpen === 'boolean' ? prevSnap.chatOpen : true;
      const prevChatFrames =
        prevSnap && Array.isArray(prevSnap.chatFrames) && prevSnap.chatFrames.length
          ? prevSnap.chatFrames
          : undefined;
      const merged: SavedArrangement = other
        ? {
            wins: mergedWins,
            ...(prevChatFrames ? { chatFrames: prevChatFrames } : {}),
            chatOpen: prevChatOpen,
          }
        : (snap as SavedArrangement);
      // An explicit empty room layout prevents an old chat snapshot from
      // bringing closed apps back after reload.
      if (!prevSnap && !merged.wins.length && !merged.chatFrames && merged.chatOpen) return base;
      const serialized = JSON.stringify(merged);
      if (JSON.stringify(prevSnap) === serialized) return base;
      const next: Record<string, SavedArrangement> = { ...base };
      delete next[roomLayoutKey];
      next[roomLayoutKey] = merged;
      const keys = Object.keys(next);
      if (keys.length > 100) {
        for (const oldKey of keys.slice(0, keys.length - 100)) {
          if (oldKey !== roomLayoutKey) delete next[oldKey];
        }
      }
      return next;
    });
  }, [roomLayoutKey, layoutRoom, allWindows, desktop.frames, chatOpen, other, mobile]);
  const [owner, attachTo] = useState('');
  const splitCreatingRef = useRef<number | null>(null);
  const deletedChatsRef = useRef<Set<string>>(new Set());
  const stateApplyGenRef = useRef(0);
  const latestArrangementStateRef = useRef({
    id,
    other,
    split,
    splitLeaf,
    roomId: room?.id || '',
    arrangements,
    ids,
    wins,
    width,
    owner,
    mobile,
    paused: !!pausedApps(data?.installedApps).canvas,
    chatIds: new Set<string>(chats.map((c) => c.id)),
  });
  latestArrangementStateRef.current = {
    id,
    other,
    split,
    splitLeaf,
    roomId: room?.id || '',
    arrangements,
    ids,
    wins,
    width,
    owner,
    mobile,
    paused: !!pausedApps(data?.installedApps).canvas,
    chatIds: new Set<string>(chats.map((c) => c.id)),
  };
  const [appOwners, assign] = useState<Record<string, string>>({});
  const baseOther = other ? (splitLeaf ? splitThread : threads[other]) : undefined;
  const firstPreview = useReplyPreview(threads[id], threads[id], prefs.pageSize || 50, alert);
  const secondPreview = useReplyPreview(baseOther, other ? threads[other] : undefined, prefs.pageSize || 50, alert);
  const otherThread = secondPreview.thread || baseOther;
  const second = !mobile && appOwners.chats === 'second' && other && otherThread;
  const canvasThread =
    (!mobile && appOwners.canvas === 'second' && other && otherThread) || firstPreview.thread || threads[id];
  const thread = firstPreview.thread || threads[id];
  const managed = second || thread;
  const navigation = useRef(0);
  const secondaryNavigation = useRef(0);
  useEffect(() => {
    if (id && room && !chosen[room.id])
      setChosen((prev) => ({ ...prev, [room.id]: prev[room.id] || id }));
  }, [id, room?.id]);
  const chatIds = new Set(chats.map((c) => c.id));
  // A pinned branch belongs to its own pane. It must not reopen a tab in the first pane.
  const tabs = Array.from(
    new Set([...(opened[room?.id || ''] || []), id]),
  ).filter((k) => chatIds.has(k));
  const rid = room?.id || '';
  function showPresentation(mode: PresentationMode) {
    if (mode !== 'dialogue') setReader(mode);
    setCompactMode(mode === 'dialogue');
    setRoomViews(prev => prev[rid] === mode ? prev : { ...prev, [rid]: mode });
  }
  const viewRoom = useRef('');
  useLayoutEffect(() => {
    if (!rid || viewRoom.current === rid) return;
    // Keep the current sheet on first load. Changing chats in a room never
    // applies a named desktop, opens HTML or switches the primary view.
    if (viewRoom.current) showPresentation(roomViews[rid] ?? 'chat');
    viewRoom.current = rid;
  }, [rid]);
  const roomVisibility = data?.appVisibility?.rooms[rid];
  const chatVisibility = data?.appVisibility?.chats[id];
  // Keep legacy device preferences until the room has an explicit shared list.
  const roomHidden = roomVisibility?.hidden ?? hiddenApps[rid] ?? [];
  const hidden = chatVisibility?.hidden ?? roomHidden;
  const original = room?.original;
  const chatTheme = useChatTheme(data, rid, id);
  const showChatLook = !chatTheme.paused || !!(id && optimisticAppear['chat:' + id]);
  const fromBloom =
    original?.palette &&
    original.look &&
    (originals[rid] ??
      (!looks[rid] &&
        !data?.desktopAppearances?.rooms?.[rid]?.data.look &&
        !(showChatLook && data?.desktopAppearances?.chats?.[id || '']?.data.look) &&
        original.configured));
  const appearanceKey = fromBloom ? 'openbloom:' + rid : rid;
  const view = mobile ? 'mobile' : 'desktop';
  const resolved = resolveDesktopAppearance({
    includeChat: showChatLook,
    data,
    room,
    chatId: id,
    view,
    localLook: looks[appearanceKey],
    localSurface: surfaces[rid],
    fromBloom: !!fromBloom,
    optimistic: {
      global: optimisticAppear['global'],
      room: rid ? optimisticAppear['room:' + rid] : undefined,
      chat: id ? optimisticAppear['chat:' + id] : undefined,
    },
  });
  const theme = resolved.theme as Chrome;
  const look = resolved.look as Look;
  const textSize = useChatTextSize(look.size);
  const customStyle = useMemo(()=>{
    if (new URLSearchParams(location.search).get('plain')==='1') return '';
    try { return theme.css ? compileThemeCSS(theme.css) : ''; }
    catch { return ''; } // Ignore a malformed older local style so recovery stays reachable.
  },[theme.css]);
  const live = !!resolved.wallpaper.live;
  const blossom = useBlossom(live ? resolved.wallpaper.url : '',prefs.reduced);
  const wallpaper = !room || live ? '' : resolved.wallpaper.url;
  const custom = resolved.wallpaper.custom;
  const scopeKeyOf = (scope: DesktopScope, r = rid, c = id) =>
    scope === 'global' ? 'global' : scope === 'room' ? 'room:' + r : 'chat:' + (c || '');
  const mergeOpt = (
    base: { look?: Partial<Look>; theme?: Partial<Chrome> } | undefined,
    patch: { look?: Record<string, unknown>; theme?: Partial<Chrome> },
  ) => {
    const out: { look?: Partial<Look>; theme?: Partial<Chrome> } = { ...(base || {}) };
    if (patch.look) {
      const nextLook: Record<string, unknown> = { ...(base?.look || {}) };
      const { frames: patchFrames, ...rest } = patch.look;
      Object.assign(nextLook, rest);
      if (patchFrames && typeof patchFrames === 'object') {
        const nextFrames: Record<string, unknown> = { ...((base?.look?.frames as Record<string, unknown>) || {}) };
        for (const v of ['desktop', 'mobile']) {
          const fv = (patchFrames as Record<string, unknown>)[v];
          if (fv === null) delete nextFrames[v];
          else if (fv && typeof fv === 'object') nextFrames[v] = { ...((nextFrames[v] as Record<string, unknown>) || {}), ...fv };
        }
        if (Object.keys(nextFrames).length) nextLook.frames = nextFrames;
        else delete nextLook.frames;
      }
      out.look = nextLook as Partial<Look>;
    }
    if (patch.theme) {
      out.theme = mergeThemes(base?.theme, patch.theme);
    }
    return out;
  };
  const diffLook = (base: Look, next: Look): Record<string, unknown> | null => {
    const delta: Record<string, unknown> = {};
    const keys: (keyof Look)[] = [
      'adaptive', 'autoTint', 'opacity', 'mobile', 'blur', 'bubble', 'frost',
      'size', 'font', 'x', 'y', 'zoom', 'fit', 'accent', 'icons', 'cards',
      'scene', 'sceneStrength',
    ];
    for (const k of keys) {
      if (next[k] !== base[k]) delta[k] = next[k];
    }
    if (next.autoTint === false && base.autoTint !== false && delta.accent === undefined) {
      delta.accent = next.accent;
    }
    const baseFrames = base.frames || {};
    const nextFrames = next.frames || {};
    const frameDelta: Record<string, unknown> = {};
    for (const v of ['desktop', 'mobile'] as const) {
      const bf = baseFrames[v];
      const nf = nextFrames[v];
      if (bf && !nf) {
        frameDelta[v] = null;
      } else if (nf && (!bf || bf.x !== nf.x || bf.y !== nf.y || bf.zoom !== nf.zoom || bf.fit !== nf.fit)) {
        frameDelta[v] = nf;
      }
    }
    if (Object.keys(frameDelta).length) delta.frames = frameDelta;
    return Object.keys(delta).length ? delta : null;
  };
  const serverEntryFor = (scope: DesktopScope, r = rid, c = id) => {
    const store = data?.desktopAppearances;
    if (!store) return null;
    if (scope === 'global') return store.global || null;
    if (scope === 'room') return r ? store.rooms?.[r] || null : null;
    return c ? store.chats?.[c] || null : null;
  };
  // A fast follow-up edit may land after the previous response but before
  // React commits setData. Keep the acknowledged revision through that gap.
  useLayoutEffect(() => {
    for (const key of appearRev.current.keys()) {
      if (!appearPending.current.get(key) && !optimisticAppear[key]) appearRev.current.delete(key);
    }
  }, [optimisticAppear]);
  const saveScopedAppearance = (
    scope: DesktopScope,
    patch: { look?: Record<string, unknown>; theme?: Partial<Chrome> },
    targetRoomId = rid,
    targetChatId = id,
  ) => {
    if (scope !== 'global' && !targetRoomId) return;
    if (scope === 'chat' && !targetChatId) return;
    const key = scopeKeyOf(scope, targetRoomId, targetChatId);
    const serverEntry = serverEntryFor(scope, targetRoomId, targetChatId);
    // The first room edit migrates any device-only appearance. Keep the local
    // fallback for failed saves and Undo. Explicit Reset clears both copies.
    if (scope === 'room' && !serverEntry && !appearPending.current.get(key) && !appearRev.current.has(key)) {
      patch = mergeOpt({ look: looks[appearanceKey], theme: surfaces[targetRoomId] }, patch);
    }
    setOptimisticAppear((prev) => ({
      ...prev,
      [key]: mergeOpt(prev[key] ?? serverEntry?.data, patch),
    }));
    appearPending.current.set(key, (appearPending.current.get(key) || 0) + 1);
    const prevChain = appearQueue.current.get(key) || Promise.resolve();
    const initialRev = serverEntry?.revision || 'initial';
    const nextChain = prevChain
      .catch(() => {})
      .then(async () => {
        const expectedRevision = appearRev.current.get(key) ?? initialRev;
        try {
          const res = await api<{
            scopeType: DesktopScope;
            scopeId: string;
            data: { look?: Partial<Look>; theme?: Partial<Chrome> };
            revision: string;
            updated: number;
          }>('desktopAppearance', {
            scope,
            room: targetRoomId,
            ...(scope === 'chat' ? { chat: targetChatId } : {}),
            ...(patch.look !== undefined ? { look: patch.look } : {}),
            ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
            expectedRevision,
          });
          appearRev.current.set(key, res.revision);
          setData((prev) => {
            if (!prev) return prev;
            const cur = prev.desktopAppearances || { global: null, rooms: {}, chats: {} };
            const entry =
              res.data && Object.keys(res.data).length
                ? { data: res.data, revision: res.revision, updated: res.updated }
                : null;
            if (res.scopeType === 'global') {
              return { ...prev, desktopAppearances: { ...cur, global: entry } };
            }
            if (res.scopeType === 'room') {
              const rooms = { ...cur.rooms };
              if (entry) rooms[res.scopeId] = entry;
              else delete rooms[res.scopeId];
              return { ...prev, desktopAppearances: { ...cur, rooms } };
            }
            const chatsMap = { ...cur.chats };
            if (entry) chatsMap[res.scopeId] = entry;
            else delete chatsMap[res.scopeId];
            return { ...prev, desktopAppearances: { ...cur, chats: chatsMap } };
          });
          const remaining = (appearPending.current.get(key) || 1) - 1;
          appearPending.current.set(key, Math.max(0, remaining));
          if (remaining <= 0) {
            setOptimisticAppear((prev) => {
              if (!(key in prev)) return prev;
              const next = { ...prev };
              delete next[key];
              return next;
            });
            void refresh();
          }
        } catch (err) {
          appearPending.current.set(key, 0);
          appearRev.current.delete(key);
          setOptimisticAppear((prev) => {
            if (!(key in prev)) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
          });
          errorOf(err);
          void refresh();
        }
      });
    appearQueue.current.set(key, nextChain);
  };
  const resetScopedDesktop = async (scope: DesktopScope, targetRoomId = rid, targetChatId = id) => {
    if (scope !== 'global' && !targetRoomId) return;
    if (scope === 'chat' && !targetChatId) return;
    const key = scopeKeyOf(scope, targetRoomId, targetChatId);
    const serverEntry = serverEntryFor(scope, targetRoomId, targetChatId);
    const expectedRevision = appearRev.current.get(key) ?? serverEntry?.revision ?? 'initial';
    appearPending.current.set(key, 0);
    appearRev.current.delete(key);
    setOptimisticAppear((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    if (scope === 'room') {
      setLooks((prev) => {
        if (!prev[targetRoomId] && !prev['openbloom:' + targetRoomId]) return prev;
        const next = { ...prev };
        delete next[targetRoomId];
        delete next['openbloom:' + targetRoomId];
        return next;
      });
      saveSurfaces((prev) => {
        if (!prev[targetRoomId]) return prev;
        const next = { ...prev };
        delete next[targetRoomId];
        return next;
      });
      setOriginals((prev) => {
        if (!Object.hasOwn(prev, targetRoomId)) return prev;
        const next = { ...prev };
        delete next[targetRoomId];
        return next;
      });
    }
    await act('resetDesktopAppearance', {
      scope,
      room: targetRoomId,
      ...(scope === 'chat' ? { chat: targetChatId } : {}),
      expectedRevision,
    });
  };
  const makeScopeInfo = (scope: DesktopScope, setScope: (s: DesktopScope) => void): ScopeInfo => ({
    scope,
    setScope,
    hasChat: resolved.hasChatOverride,
    hasRoom: resolved.hasRoomOverride,
    onResetDesktop: (s) => void resetScopedDesktop(s),
  });
  const historyRevision = [
    data?.desktopHistoryVersion || '',
    resolved.revisions.room,
    resolved.revisions.chat,
    resolved.wallpaper.revision,
    resolved.decoration?.revision || '',
  ].join(':');
  useEffect(() => {
    setAppearanceScope('chat');
    setThemeScope('room');
    setWallScope('room');
  }, [rid]);
  const glass = useGlass(
    wallpaper,
    look,
    mobile,
    fromBloom ? original.palette.surface : undefined,
    live && original?.palette?.accent ? '' : room ? art(room) : '',
    original?.palette?.accent,
  );
  const visible = !!sceneOwner || (mobile ? sheet !== 'peek' : chatOpen);
  const choices = useMemo(
    () => modelChoices(data?.connections || [], data?.customModels || []),
    [data?.connections, data?.customModels],
  );
  const choice = choices.find((m) => m.id === model);
  const selectedApi = data?.connections.find((c) =>
    choice ? c.id === choice.connectionId : model.startsWith(c.id + ':'),
  );
  const modelName =
    choice && data && data.connections.length > 1
      ? choice.server + ' · ' + choice.name
      : choice?.name || '';
  const engine = choice?.provider || 'compatible';
  const customTuning = useCustomTuning();
  const branchThinking = useBranchThinking(saved => {
    const key = saved.chat.id;
    setThreads(prev => {
      const next = withSavedThinking(prev[key], saved);
      return next === prev[key] ? prev : { ...prev, [key]: next };
    });
    setSplitThread(prev => withSavedThinking(prev, saved));
    firstPreview.patch(prev => withSavedThinking(prev, saved));
    secondPreview.patch(prev => withSavedThinking(prev, saved));
    // A snapshot started before the acknowledgement may still carry the
    // previous revision. Supersede it without blocking the sampler queue.
    if (reads.current.has(key)) void load(key).catch(errorOf);
  });
  const sharedTuning = (item:ModelChoice) => tuningFor(item.provider,
    item.custom ? customTuning.value(item.custom) as Tuning : profiles[item.baseRef], item.capacity);
  const tuningOf = (item:ModelChoice, target=thread) => ({
    ...sharedTuning(item), ...branchThinking.value(target,item.id),
  });
  const tune = choice ? tuningOf(choice) : tuningFor(engine, undefined);
  const writeThinking = (target:Thread,item:ModelChoice,value:ReturnType<typeof thinkingOf>|null) =>
    branchThinking.save(target,item.id,value,target!==threads[target.chat.id],load,errorOf);
  const saveTuning = (t:Tuning,item=choice,target=thread) => {
    if (!item) return;
    const normalized=tuningFor(item.provider,t);
    const next=thinkingOf(normalized);
    const shared=sharedTuning(item);
    if (JSON.stringify(next)!==JSON.stringify(thinkingOf(tuningOf(item,target)))) {
      // Resetting the last changed field restores inheritance.
      const inherit=JSON.stringify(next)===JSON.stringify(thinkingOf(shared));
      void writeThinking(target,item,inherit?null:next);
    }
    // A chat adjustment must never leak into another branch through the
    // shared sampler profile, even when changing presets or another slider.
    const rest={...normalized,...thinkingOf(shared)};
    if (JSON.stringify(rest)===JSON.stringify(shared)) return;
    if (item.custom) void customTuning.save(act,item.custom,rest);
    else setProfiles(prev=>({...prev,[item.baseRef]:rest}));
  };
  useEffect(() => {
    // Never silently route a draft to another API after refresh or disconnect.
    if (!model && data?.connections.length === 1 && choices.length === 1) setModel(choices[0].id);
  }, [data?.connections, choices, model]);
  useEffect(() => {
    if (selectedApi?.router === 'llama-swap' && choice?.baseModel) {
      void api('probe', { id: selectedApi.id, model: choice.baseModel }).catch(() => {});
    }
  }, [selectedApi?.id, selectedApi?.router, choice?.baseModel]);
  const hasLlamaSwap = (data?.connections || []).some((c) => c.router === 'llama-swap');
  useEffect(() => {
    if (!hasLlamaSwap) {
      setSwapSummary({ configured: false, connections: [] });
      return;
    }
    let alive = true;
    const pull = () => {
      void api<LlamaSwapSummary>('llamaswap/summary')
        .then((s) => {
          if (alive) setSwapSummary(s);
        })
        .catch(() => {});
    };
    pull();
    const onSwap = () => pull();
    window.addEventListener('bloom-llamaswap-change', onSwap);
    const poll = setInterval(() => {
      if (!document.hidden) pull();
    }, 15000);
    return () => {
      alive = false;
      window.removeEventListener('bloom-llamaswap-change', onSwap);
      clearInterval(poll);
    };
  }, [hasLlamaSwap, data?.connections?.length]);
  const swapStates = useMemo(() => {
    const map: Record<string, { state: string; since?: number | null }> = {};
    for (const c of swapSummary.connections) {
      for (const m of c.models) map[c.id + ':' + m.id] = { state: m.state, since: m.since };
    }
    return map;
  }, [swapSummary]);
  // Being resident in VRAM does not make an explicitly selected preset automatic.
  useEffect(() => {
    if (!followLoaded || !swapSummary.configured || choice?.custom) return;
    if (model && (!choice || choice.router !== 'llama-swap')) return;
    const ready = swapSummary.connections.flatMap((c) =>
      c.connected ? c.models.filter((m) => m.state === 'ready').map((m) => c.id + ':' + m.id) : [],
    );
    if (ready.includes(model)) return;
    const next = ready.find((ref) => choices.some((candidate) => candidate.id === ref));
    if (next) setModel(next);
  }, [followLoaded, swapSummary, choices, choice, model]);
  const loadSwapModel = (connId: string, modelId: string, selectRef?: string) => {
    const targetRef = selectRef || connId + ':' + modelId;
    setModel(targetRef);
    setFollowLoaded(false);
    void api('llamaswap/load', { id: connId, model: modelId }).catch(errorOf);
  };
  const unloadSwapModel = (connId: string, modelId: string) => {
    void api('llamaswap/unload', { id: connId, model: modelId }).catch(errorOf);
  };
  const pickChatModel = (ref: string) => {
    setModel(ref);
    setFollowLoaded(false);
  };
  const openLlamaSwapLogs = (connection: string) => {
    setSwapTab((prev) => ({ connection, page: 1, seq: prev.seq + 1 }));
    open('llamaswap');
  };
  const pinnedThreads = useRef<Set<string>>(new Set());
  pinnedThreads.current = new Set([id, other, ...wins.map(w => canvasOriginMeta[w.id]?.chatId)]
    .filter((key): key is string => !!key));
  const [presentations,present] = useState<Array<Presentation & {chat:string}>>([]);
  const views = useRef({ id, other, visible, room: room?.id, splitLeaf });
  views.current = { id, other, visible, room: room?.id, splitLeaf };
  const reads = useRef(new Map<string, { patch?: Checkpoint }>());
  const stateRequest = useRef(Promise.resolve());
  const active = mobile ? wins.filter((w) => !w.hidden).at(-1) : undefined;
  // On entering phone layout the old desktop chat otherwise covers the foreground app.
  // Only collapse on the transition, so the user can still raise chat above an app.
  const desktopAppFocused = useRef(!mobile);
  useLayoutEffect(() => {
    if (!mobile) return;
    if (desktopAppFocused.current && active) setSheet('peek');
    // A temporary excursion to landscape must preserve a deliberately raised phone chat.
    desktopAppFocused.current = false;
  }, [mobile, active, setSheet]);
  const initiative=useInitiative({
    chat:id,leaf:thread?.chat.leaf||'',model,
    available:!!thread && !!choice && !room?.group && online && !firstPreview.origin && !firstPreview.loading,
    job:data?.jobs.find(j=>j.chat===id),
    report:text=>notify({text}),
    send:(trigger,valid)=>requestReply(thread,'generate',{mode:'send',profile:profileFor(thread)},false,false,trigger,valid),
  });
  const visibleApps = useRef<AppId[]>([]);
  visibleApps.current = mobile
    ? active
      ? [active.id]
      : desktopApp ? [desktopApp] : []
    : wins.filter((w) => !w.hidden).map((w) => w.id);
  if (!mobile && desktopApp) visibleApps.current.push(desktopApp);
  useLayoutEffect(()=>{
    updateDesktop({room:rid,chat:id,leaf:thread?.chat.leaf||'',mobile,
      initiative:initiative.level,interact:initiative.interact,
      windows:visibleApps.current.filter(k=>!hidden.includes(k)),paused:!!pausedApps(data?.installedApps).canvas});
  });
  const floating = !!desktop.frames[0] && !other;
  const reserved = chatOpen && !(chatMode==='compact' && !other) && !floating;
  const right = reserved ? width + 24 + (other ? 376 : 0) : 0;
  const wide = innerWidth - right > 325 ? innerWidth - right : innerWidth;
  const offsetX = !mobile && !other && dock==='left' && wide !== innerWidth ? right : 0;
  const errorOf = (e: unknown) => alert(e instanceof Error ? e.message : String(e));
  const modelStars = useModelFavorites(data?.favoriteModels, refreshLatest, errorOf);
  const pageSizeRef = useRef(prefs.pageSize ?? 50);
  pageSizeRef.current = prefs.pageSize ?? 50;

  async function hydrateTurns(chatId: string, ids: string[], leaf?: string, isSplit = false,
    local?: ReturnType<typeof useReplyPreview>) {
    if (!ids.length) return;
    const fetched: Turn[] = [];
    for (let start = 0; start < ids.length; start += 200) {
      fetched.push(...await api<Turn[]>('turnPage', { chat: chatId, leaf, ids: ids.slice(start, start + 200) }));
    }
    if (!fetched?.length) return;
    const byId = new Map(fetched.map((t) => [t.id, t]));
    const apply = (prev?: Thread) => hydratePage(prev, chatId, leaf, byId);
    if (local) local.patch(apply);
    else if (isSplit) setSplitThread(apply);
    else setThreads(prev => {
      const next = apply(prev[chatId]);
      return !next || next === prev[chatId] ? prev : { ...prev, [chatId]: next };
    });
  }

  async function load(key: string, keepHydratedArg?: unknown, signal?:AbortSignal) {
    const keepHydrated = typeof keepHydratedArg === 'boolean' ? keepHydratedArg : true;
    // A full read may finish after a newer checkpoint, including one replayed on wake.
    const read: { patch?: Checkpoint } = {};
    reads.current.set(key, read);
    const limit = pageSizeRef.current || 50;
    try {
      const result = await api<Thread>('thread?id=' + key + '&compact=1&pageSize=' + limit, undefined, signal);
      const thread = withCheckpoint(result, read.patch);
      if (!deletedChatsRef.current.has(key)) {
        const pinned = pinnedThreads.current;
        if (reads.current.get(key) === read) {
          setThreads(prev => rememberThread(prev, mergeHydrated(prev[key], thread, keepHydrated), pinned));
        } else {
          setThreads(prev => prev[key] ? prev : rememberThread(prev, thread, pinned));
        }
      }
      return thread;
    } finally {
      if (reads.current.get(key) === read) reads.current.delete(key);
    }
  }
  // Keep the pinned branch independent of the primary tab. A new receipt
  // must load even if its stream event reached us before the POST returned.
  const sharedOther = other ? threads[other] : undefined;
  useEffect(() => {
    if (!other || !splitLeaf || !sharedOther) return;
    const pending = splitReply.current;
    let leaf = splitLeaf;
    if (pending?.chat === other && pending.leaf === splitLeaf) {
      if (pending.comparison) {
        const group = sharedOther.comparisons?.find(g => g.id === pending.comparison);
        if (group && group.status !== 'running') {
          const first = group.candidates.map(c => sharedOther.runs?.find(run => run.id === c.job && run.status === 'done'))
            .find(run => run?.target);
          if (first?.target) leaf = first.target;
        }
      } else if (pending.parent && !sharedOther.turns.some(t => t.id === leaf) &&
        sharedOther.turns.some(t => t.id === pending.parent)) {
        // Stop before the first token removes only the empty placeholder.
        leaf = pending.parent;
      }
    }
    const token = ++splitRead.current;
    const controller = new AbortController();
    void readBranch(other, leaf, pageSizeRef.current || 50, controller.signal).then(next => {
      if (splitRead.current !== token || controller.signal.aborted) return;
      if (leaf !== splitLeaf) setSplitLeaf(leaf);
      setSplitThread(prev => mergeHydrated(prev, next, prev?.pageSize === next.pageSize));
    }).catch(error => {
      if (!controller.signal.aborted && splitRead.current === token) errorOf(error);
    });
    return () => controller.abort();
  }, [other, splitLeaf, sharedOther]);
  const prevPageSize = useRef(prefs.pageSize ?? 50);
  useEffect(() => {
    const nextSize = prefs.pageSize ?? 50;
    if (prevPageSize.current === nextSize) return;
    prevPageSize.current = nextSize;
    if (views.current.id) void load(views.current.id, false);
    if (views.current.other && views.current.other !== views.current.id) void load(views.current.other, false);
  }, [prefs.pageSize]);
  // The delete response and a sync from another device can race. Load
  // the new primary once before dropping the old one. A render without
  // a primary thread would replace the entire desktop with the boot screen.
  const replacements = useRef(new Map<string, Promise<Thread>>());
  function loadReplacement(key: string) {
    const existing = replacements.current.get(key);
    if (existing) return existing;
    const pending = load(key).finally(() => replacements.current.delete(key));
    replacements.current.set(key, pending);
    return pending;
  }
  function refresh() { return refreshSnapshot(); }
  function refreshSnapshot(signal?:AbortSignal) {
    const request = api<Data>('state',undefined,signal).then(async (d) => {
      if (stateRequest.current !== request) return;
      const current = views.current;
      if (current.id && !d.chats.some(c => c.id === current.id)) {
        const next = d.chats.find(c => c.room === current.room);
        if (next) {
          deletedChatsRef.current.delete(next.id);
          try { await loadReplacement(next.id); }
          catch (error) { if (stateRequest.current === request) errorOf(error); }
          if (stateRequest.current !== request) return;
        }
      }
      ++stateApplyGenRef.current;
      // A restore can arrive from a different client. Release the stale-read
      // guard only for IDs confirmed active in this authoritative snapshot.
      for (const chat of d.chats) deletedChatsRef.current.delete(chat.id);
      if (d.trashedChats?.length) {
        const archived = new Set(d.trashedChats.map(item=>item.id));
        for (const key of archived) deletedChatsRef.current.add(key);
        setThreads(prev => {
          if (!Object.keys(prev).some(key=>archived.has(key))) return prev;
          return Object.fromEntries(Object.entries(prev).filter(([key])=>!archived.has(key)));
        });
        setChosen(prev => {
          if (!Object.values(prev).some(key=>archived.has(key))) return prev;
          return Object.fromEntries(Object.entries(prev).filter(([,key])=>!archived.has(key)));
        });
      }
      setData(d);
      alert((prev) => (prev === 'Server unavailable' ? '' : prev));
    });
    stateRequest.current = request;
    return request;
  }

  async function refreshLatest() {
    // A server event can supersede the read started by a tap. Wait for a
    // snapshot to reach setData or for the latest read to fail.
    let request = refresh();
    for (;;) {
      try {
        await request;
      } catch (error) {
        if (stateRequest.current === request) throw error;
      }
      if (stateRequest.current === request) return;
      request = stateRequest.current;
    }
  }
  function switchSplit(key: string) {
    ++splitRead.current;
    splitReply.current = undefined;
    setSplitLeaf('');
    setSplitThread(undefined);
    setSplit(key);
  }
  const choose = async (key: string, rid?: string, secondary = false): Promise<boolean> => {
    const targetRid = rid || latestArrangementStateRef.current.roomId;
    const navRef = secondary ? secondaryNavigation : navigation;
    const n = ++navRef.current;
    try {
      const leaving=secondary ? latestArrangementStateRef.current.other : latestArrangementStateRef.current.id;
      if (leaving && leaving !== key) await flushSelections(leaving);
      if (!threads[key]) await load(key);
    } catch (e) {
      errorOf(e);
      return false;
    }
    if (n !== navRef.current) return false;
    const cur = latestArrangementStateRef.current;
    const curIdValid = !!cur.id && cur.chatIds.has(cur.id);
    const curOtherValid = !!cur.other && cur.chatIds.has(cur.other);
    if (secondary && key === cur.other && cur.splitLeaf) return true;
    if (secondary && key !== cur.id) {
      ++localCursorInvalidationRef.current;
      setOpened((prev) => ({
        ...prev,
        [targetRid]: Array.from(
          new Set([...(prev[targetRid] || []), ...(curOtherValid ? [cur.other!] : []), key]),
        ),
      }));
      switchSplit(key);
      return true;
    }
    if (secondary && curOtherValid) {
      ++localCursorInvalidationRef.current;
      switchSplit(curIdValid ? cur.id! : '');
      key = cur.other!;
    }

    setChosen((prev) => ({ ...prev, [targetRid]: key }));
    setOpened((prev) => ({
      ...prev,
      [targetRid]: Array.from(
        new Set([
          ...(prev[targetRid] || []),
          ...(cur.roomId === targetRid && curIdValid ? [cur.id!] : []),
          key,
        ]),
      ),
    }));
    if (key === cur.other && !cur.splitLeaf) {
      ++localCursorInvalidationRef.current;
      switchSplit(curIdValid ? cur.id! : '');
    }
    return true;
  };
  const canLeaveEditor = (key:string) => window.dispatchEvent(new Event('bloom-leave-'+key,{cancelable:true}));
  const canLeaveBooks = () => window.dispatchEvent(new Event('bloom-leave-books', { cancelable: true }));
  const canLeaveModels = () => window.dispatchEvent(new Event('bloom-leave-models', { cancelable: true }));
  const resetSwapTab = () => setSwapTab({ page: 0, seq: 0, connection: '' });
  const enter = (rid: string) => {
    if (!canLeaveModels() || !canLeaveBooks() || !canLeaveEditor('files') || !canLeaveEditor('notes')) return;
    resetSwapTab();
    ++roomVisitEpochRef.current;
    ++navigation.current;
    ++secondaryNavigation.current;
    ++localCursorInvalidationRef.current;
    pendingSplitExitRef.current = false;
    suppressedSnapRef.current = null;
    splitCreatingRef.current = null;
    wasSplitRef.current = false;
    splitBaselineRef.current.clear();
    splitEditedWinsRef.current.clear();
    desktop.reset();
    setRoom(rid);
    setRequestedDraft(undefined);
    setCanvas('');
    attachTo('');
    assign({});
    setCanvasOriginMeta({}); setCanvasOriginThreads({});
    mobileReturnToChat.current = null;
    setSplit('');
    splitRead.current++;
    setSplitLeaf('');
    setSplitThread(undefined);
    showSheet();
    setChatOpen(true);
    setFront(false);
    setLayoutRoom('');
    windows([]);
    popup('');
  };
  const openChatIntent = async (cid: string, targetRoom?: string) => {
    const resolvedRoom = targetRoom || latestArrangementStateRef.current.roomId;
    const token = ++navIntentTokenRef.current;
    forceOpenChatRef.current = cid;
    try {
      const ok = await choose(cid, resolvedRoom);
      if (!ok || navIntentTokenRef.current !== token) {
        if (navIntentTokenRef.current === token && forceOpenChatRef.current === cid) {
          forceOpenChatRef.current = null;
        }
        return false;
      }
      const cur = latestArrangementStateRef.current;
      if (!resolvedRoom || resolvedRoom === cur.roomId) {
        if (cur.mobile) showSheet();
        else setChatOpen(true);
      }
      return true;
    } finally {
      if (
        navIntentTokenRef.current === token &&
        cid === latestArrangementStateRef.current.id
      ) {
        forceOpenChatRef.current = null;
      }
    }
  };
  const openSplitBranch = (chatId: string, leafId: string) => {
    if (split === chatId && splitLeaf === leafId && splitThread) {
      void secondPreview.previewReply(null);
      return;
    }
    ++secondaryNavigation.current;
    ++localCursorInvalidationRef.current;
    splitReply.current = undefined;
    desktop.reset();
    setChatOpen(true);
    setSplit(chatId);
    setSplitLeaf(leafId);
    setSplitThread(undefined);
    ++splitRead.current;
  };
  useEffect(() => {
    if (room && data?.trashedRooms?.some(r => r.id === roomId)) enter(room.id);
    else if (!roomId && room) setRoom(room.id);
  }, [roomId, room?.id, data?.trashedRooms]);
  const perform = async (type: string, input: object = {}, secondary = false) => {
    if(type==='stop' && !Object.hasOwn(input,'job')) initiative.cancel();
    const originEpoch = roomVisitEpochRef.current;
    const originNav = navigation.current;
    const originSecondaryNav = secondaryNavigation.current;
    const originSplit = latestArrangementStateRef.current.split;
    const originRoom = latestArrangementStateRef.current.roomId;
    try {
      alert('');
      const localCursor = secondary && (type === 'select' || type === 'greeting') && !!splitLeaf;
      const originInvalidation = localCursorInvalidationRef.current;
      const originSeq = localCursor ? ++localCursorNextSeqRef.current : 0;
      const originChatId = originSplit;
      if (['branch','select','backupTree','restoreTree','edit','restoreMessage','remove','greeting'].includes(type)) await flushSelections((input as {chat?:string}).chat);
      const preview = secondary ? secondPreview : firstPreview;
      const selectionGuard = type === 'select' && preview.thread && preview.thread.chat.id === (input as {chat?:string}).chat
        ? { ...selection(preview.thread), branchOrigin: preview.origin } : {};
      const result = await api(type, type === 'select' || localCursor
        ? { ...input, ...selectionGuard, ...(localCursor && { local: true }) } : input);
      if (localCursor && result?.leaf) {
        const cur1 = latestArrangementStateRef.current;
        if (
          roomVisitEpochRef.current !== originEpoch ||
          localCursorInvalidationRef.current !== originInvalidation ||
          cur1.split !== originChatId ||
          !cur1.splitLeaf ||
          originSeq < localCursorAcceptedSeqRef.current
        ) {
          return result;
        }
        localCursorAcceptedSeqRef.current = originSeq;
        const t = await readBranch(originChatId, result.leaf, pageSizeRef.current || 50);
        const cur2 = latestArrangementStateRef.current;
        if (
          roomVisitEpochRef.current !== originEpoch ||
          localCursorInvalidationRef.current !== originInvalidation ||
          cur2.split !== originChatId ||
          !cur2.splitLeaf ||
          originSeq < localCursorAcceptedSeqRef.current
        ) {
          return result;
        }
        ++splitRead.current;
        splitReply.current = undefined;
        setSplitLeaf(result.leaf);
        setSplitThread(t);
        secondPreview.finish();
        return result;
      }
      if (type === 'game') return result;
      if (type === 'groupClone' && result.chat && (input as {options?: {appearance?: boolean}}).options?.appearance)
        chatTheme.openCopy(result.chat);
      if (type === 'restoreChat' && result.chat) deletedChatsRef.current.delete(result.chat);
      if (type === 'stop') {
        // The request can work while a phone's event stream is asleep.
        // Refresh the affected panes without waiting for a Stop event.
        const job = (input as { job?: string }).job;
        const panes = [views.current.id, views.current.other].filter(
          (key): key is string =>
            !!key && (!job || !!data?.jobs.some((j) => j.chat === key && j.id === job)),
        );
        await Promise.all([refresh(), ...panes.map(key => load(key))]);
        return result;
      }
      let deletedSplitChat = false;
      let deletedWasPrimary = false;
      if (type === 'archiveChat' && result.deleted) {
        const deleted = result.deleted;
        deletedChatsRef.current.add(deleted);
        const beforeLoad = stateApplyGenRef.current;
        let replacement: Thread | undefined;
        if (result.chat) {
          try { replacement = await loadReplacement(result.chat); }
          catch (error) { if (!deletedChatsRef.current.has(result.chat)) errorOf(error); }
        }
        const rid = result.room || originRoom;
        const sameVisit = roomVisitEpochRef.current === originEpoch;
        const userChangedSecondary =
          secondaryNavigation.current !== originSecondaryNav ||
          latestArrangementStateRef.current.split !== originSplit;
        deletedWasPrimary = sameVisit && deleted === latestArrangementStateRef.current.id;
        setOpened((prev) => ({
          ...prev,
          [rid]: (prev[rid] || []).filter((x) => x !== deleted),
        }));
        setChosen((prev) => {
          if (prev[rid] !== deleted) return prev;
          const next = { ...prev };
          delete next[rid];
          return next;
        });
        setArrangements((prev) => {
          if (!Object.hasOwn(prev, deleted)) return prev;
          const next = { ...prev };
          delete next[deleted];
          return next;
        });
        if (sameVisit) {
          if (latestArrangementStateRef.current.split === deleted) {
            deletedSplitChat = true;
            exitSplit();
          } else if (!userChangedSecondary) {
            ++secondaryNavigation.current;
          }
        }
        // If a newer sync already won, keep its choice of surviving chats.
        if (beforeLoad === stateApplyGenRef.current) stateRequest.current = Promise.resolve();
        setData((prev) => {
          if (!prev || beforeLoad !== stateApplyGenRef.current) return prev;
          const filtered = prev.chats.filter((c) => c.id !== deleted);
          const replacementId = result.chat;
          const targetRoom = result.room || rid;
          const roomHasChats = filtered.some((c) => c.room === targetRoom);
          if (!replacementId || roomHasChats || filtered.some((c) => c.id === replacementId)) {
            return { ...prev, chats: filtered };
          }
          const seedChat: Data['chats'][number] = replacement?.chat || {
            id: replacementId,
            room: targetRoom,
            title: 'New chat',
            leaf: '',
            note: '',
            updated: Date.now(),
            persona: '',
          };
          return { ...prev, chats: [seedChat, ...filtered] };
        });
        setThreads((prev) => {
          const next = { ...prev };
          delete next[deleted];
          return next;
        });
      }
      if (type === 'archiveChat') {
        const refreshReq = refresh();
        const outcome = await refreshReq.then(
          () => ({ ok: true as const }),
          (error) => ({ ok: false as const, error }),
        );
        if (!outcome.ok && stateRequest.current === refreshReq) errorOf(outcome.error);
      } else {
        if (result.chat && type !== 'generate') await load(result.chat);
        await refresh();
      }
      const userSwitchedRoom = roomVisitEpochRef.current !== originEpoch;
      const userSwitchedPrimary = navigation.current !== originNav;
      const userSwitchedSecondary =
        secondaryNavigation.current !== originSecondaryNav ||
        latestArrangementStateRef.current.split !== originSplit ||
        !latestArrangementStateRef.current.split;
      if (!userSwitchedRoom) {
        if (result.room && result.room !== latestArrangementStateRef.current.roomId) enter(result.room);
        if (result.chat && type !== 'generate') {
          if (secondary && !deletedWasPrimary) {
            if (!deletedSplitChat && !userSwitchedSecondary && result.chat !== originSplit) {
              await choose(result.chat, result.room, true);
            }
          } else if (type !== 'archiveChat' || !userSwitchedPrimary) {
            await openChatIntent(result.chat, result.room);
          }
        }
      }
      if (type === 'branch')
        notify({
          id: (input as { chat: string }).chat,
          text: 'Branch created. Continue from this turn.',
        });
      const target = (input as { chat?: string }).chat;
      if (target && type !== 'archiveChat') await load(target);
      if (type === 'select' || type === 'greeting') (secondary ? secondPreview : firstPreview).finish();
      if (type === 'new' && mobile) showSheet();
      return result;
    } catch (e) {
      errorOf(e);
      return undefined;
    }
  };
  const act: Action = perform;
  const secondAct: Action = (type, input) => perform(type, input, true);
  useEffect(() => {
    const stopViewport = followViewport();
    const resize = () => {
      setMobile(isPhoneViewport());
      setViewportSize(innerWidth + 'x' + innerHeight);
    };
    resize();
    const keyboard = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        popup((p) => (p === 'apps' ? '' : 'apps'));
      }
      if (e.altKey && (e.key === '`' || e.key === '~' || e.code === 'Backquote')) {
        e.preventDefault();
        windows((prev) => cycleWindowFocus(prev, e.shiftKey ? -1 : 1));
      }
    };
    const unsubscribe = listen({
      connected,
      busy: () => activeJob.current,
      memory(_chat, patch) {
        const preview = patch.content ? patch.content.slice(0, 72) : '';
        const text =
          patch.action === 'save'
            ? 'Saved memory: ' + preview
            : patch.action === 'update'
              ? 'Updated memory: ' + preview
              : 'Deleted a saved memory';
        notify({ text });
      },
      present(chat, target) {
        const view = views.current;
        if (document.hidden || !view.visible || (chat!==view.id && (chat!==view.other || view.splitLeaf))) return;
        present(queue => [...queue.filter(item => item.chat!==chat), {...target,chat}]);
      },
      studio(_chat, patch) {
        if (patch?.openStudio && patch.room === views.current.room) window.dispatchEvent(new Event('bloom-open-media'));
      },
      checkpoint(chat, patch) {
        const read = reads.current.get(chat);
        if (read) read.patch = patch;
        if (views.current.id !== chat && views.current.other !== chat) return;
        signalDevice('checkpoint',0,'chat');
        streams.publish(chat, patch);
      },
      async update(changes,signal) {
        const { id, other } = views.current;
        // A full sync can mean another client just archived the visible
        // conversation. Resolve membership first to avoid a failed thread
        // request triggering a needless EventSource reconnect.
        const requests: Promise<void>[] = [];
        if (changes) requests.push(refreshSnapshot(signal));
        else await refreshSnapshot(signal);
        if (signal?.aborted) return;
        for (const [chat, event] of changes ?? [
          [id, 'sync'],
          [other, 'sync'],
        ]) {
          const open = chat === id || chat === other;
          if (!chat || deletedChatsRef.current.has(chat) || (!open && event !== 'done')) continue;
          requests.push(
            load(chat, true,signal).then((t) => {
              const viewed = appViewer.current;
              if (viewed && visibleApps.current.includes(viewed.app) && viewed.leaf === t.chat.leaf) return;
              const view = views.current;
              if (event === 'done' && (!view.visible || (chat !== view.id && chat !== view.other))) {
                notify({
                  id: chat,
                  text: visibleReply(t.turns.find((m) => m.id === t.chat.leaf)?.content || '').slice(0, 96) || 'New reply',
                });
              }
            }),
          );
        }
        await Promise.all(requests);
      },
    });
    void refresh().catch(() => alert('Server unavailable'));
    const openMedia = () => open('media');
    window.addEventListener('bloom-open-media', openMedia);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void api<{ changed?: boolean }>('refreshAll', { minAgeMs: 10000 })
          .then((r) => {
            if (r?.changed) void refresh();
          })
          .catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('resize', resize);
    window.addEventListener('keydown', keyboard);
    return () => {
      unsubscribe();
      window.removeEventListener('bloom-open-media', openMedia);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('resize', resize);
      stopViewport();
      window.removeEventListener('keydown', keyboard);
    };
  }, []);
  const needSystemInfo = !mobile || active?.id === 'system' || active?.id === 'llamaswap';
  useEffect(() => {
    if (id) void load(id).catch(errorOf);
    if (other) void load(other).catch(errorOf);
  }, [id, other]);
  useEffect(() => {
    if (!toast) return;
    if (toast.id && visible && (toast.id === id || toast.id === other)) {
      notify(undefined);
      return;
    }
    const timer = setTimeout(() => notify(undefined), 8000);
    return () => clearTimeout(timer);
  }, [toast, visible, id, other]);
  // Only live completion events ask for focus. Wait for both refreshed snapshots
  // so the window has a source and a newly installed app has a launcher.
  useEffect(() => {
    if (!presentations.length) return;
    const expire = window.setTimeout(() => present([]), 10000);
    return () => clearTimeout(expire);
  }, [presentations]);
  useEffect(() => {
    if (!data || !room || !chat || !thread || !presentations.length) return;
    for (const item of presentations) {
      const secondary = item.chat !== id;
      const current = threads[item.chat];
      const discard = () => present(q => q.filter(p => p !== item));
      if (!visible || document.hidden || (secondary && (mobile || other!==item.chat || splitLeaf))) {
        discard();
        continue;
      }
      if (current?.chat.leaf!==item.turn || data.jobs.some(j => j.chat===item.chat && j.status==='running') ||
          !current.runs?.some(r => r.target===item.turn && r.status==='done') ||
          (item.app && !installed(item.app as AppId))) continue;
      discard();
      const pane = secondary ? 'second' : 'first';
      if (item.installFailed) notify({text:'App could not be installed. The original is in Canvas.'});
      if (item.canvas && !mobile) open('canvas:'+item.turn, pane);
      if (item.app) {
        open(item.app, pane);
        if (mobile) mobileReturnToChat.current=item.app as AppId;
      }
      else if (mobile && item.popup)
        window.dispatchEvent(new CustomEvent('bloom-present-canvas',{detail:item.turn}));
    }
  },[presentations,threads,data,visible,id,other,splitLeaf,mobile]);
  // open() reads this render's launchers. Wait for the installation to reach the room snapshot.
  useEffect(() => {
    if (!installing?.appId || !thread) return;
    setInstalling(undefined);
    if (installing.visit === roomVisitEpochRef.current) open('vault-' + installing.appId);
  }, [installing, thread]);
  if (!data || !room || !chat || !thread)
    return (
      <main className="boot">
        {error || 'Opening Bloom…'}
        {error && <button onClick={() => location.reload()}>Retry</button>}
      </main>
    );
  const patch = (key: AppId, v: Partial<Win>) =>
    windows((prev) => prev.map((w) => (w.id === key ? { ...w, ...v } : w)));
  const setDesktopPlacement = (key?: AppId) => {
    setDesktopApps(prev => {
      const next = { ...prev };
      if (key) next[room.id] = key;
      else delete next[room.id];
      return next;
    });
  };
  const placeDesktop = (key?: AppId) => {
    setDesktopPlacement(key);
    if (!key) return;
    // Replacing a desktop minimizes the old one, retaining its live iframe.
    windows(wins.map(w => w.id === key ? { ...w, hidden: true, fullscreen: false }
      : mobile ? { ...w, hidden: true } : w));
    if (mobile) {
      mobileReturnToChat.current = null;
      setSheetHeight(null);
      setSheet('peek');
    }
  };
  const focusWindow = (key: AppId) => {
    if (key === desktopApp) return open(key);
    if (!mobile) { desktopAppFocused.current = true; setFront(false); }
    if (mobile) {
      if (sheet !== 'peek') {
        mobileReturnToChat.current = key === 'canvas' || isCanvasWindowId(key) ? key : null;
        setSheet('peek');
      } else if (mobileReturnToChat.current && mobileReturnToChat.current !== key) {
        mobileReturnToChat.current = null;
      }
    }
    windows((prev) => {
      const target = prev.find((w) => w.id === key);
      if (!target) return prev;
      return [...prev.filter((w) => w.id !== key), { ...target, hidden: false }];
    });
  };
  const close = (key: AppId) => {
    if (key === desktopApp) placeDesktop();
    if (key === 'models' && !canLeaveModels()) return;
    if ((key === 'notes' || key === 'files') && !canLeaveEditor(key)) return;
    if (key === 'lorebooks' && !canLeaveBooks()) return;
    if (key === 'llamaswap') resetSwapTab();
    if (key === 'media') setRequestedDraft(undefined);
    if (isCanvasWindowId(key)) {
      setCanvasOriginMeta((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setCanvasOriginThreads((prev) => {
        if (!prev[key]) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
    windows((prev) => prev.filter((w) => w.id !== key));
    if (mobile && mobileReturnToChat.current === key && sheet === 'peek') {
      mobileReturnToChat.current = null;
      setSheet('full');
    } else if (mobileReturnToChat.current === key) {
      mobileReturnToChat.current = null;
    }
  };
  const quietRefreshCatalog = () => {
    void api<{ changed?: boolean }>('refreshAll', { minAgeMs: 10000 })
      .then((r) => {
        if (r?.changed) void refresh();
      })
      .catch(() => {});
  };
  function open(value: string, source = '') {
    attachTo(source);
    if (
      value === 'lineup' || value === 'switch' ||
      value === 'models' ||
      value.startsWith('compare:') ||
      value.startsWith('compareTurn:')
    ) {
      quietRefreshCatalog();
    }

    if (
      value.startsWith('compare:') ||
      value.startsWith('compareTurn:') ||
      value.startsWith('testTune:')
    ) {
      if (!value.startsWith('compareFork:')) setCompareSeed(undefined);
      popup(value);
      return;
    }
    if (['apps', 'lineup', 'appearance', 'wallpaper', 'switch', 'quick', 'limits', 'tile'].includes(value)) {
      if (value === 'wallpaper') {
        setWallScope(resolved.wallpaper.source === 'chat' ? 'chat' : 'room');
      }
      popup((v) => (v === value && owner === source ? '' : value));
      return;
    }
    popup('');
    const [name, selected] = value.split(':');
    // A new editor should show the design the user sees. Resuming one keeps
    // their chosen target, including when they are editing a room default.
    if(name==='themes' && !wins.some(w=>w.id==='themes')){
      const local=id && (optimisticAppear['chat:'+id] ?? data?.desktopAppearances?.chats?.[id]?.data);
      setThemeScope(showChatLook && local && local.theme ? 'chat' : 'room');
    }
    const originThread = !mobile && source === 'second' && other
      ? (splitLeaf && splitThread ? splitThread : otherThread) || thread
      : thread;
    const canvasId = name === 'canvas' && selected && !mobile;
    // A fork already displayed in its original window should focus it.
    const existingCanvas = canvasId && installedWindows.find(w=>isCanvasWindowId(w.id) &&
      canvasOnPath(originThread,canvasTurnFromWindowId(w.id))?.id===selected);
    const key = (existingCanvas ? existingCanvas.id : canvasId ? canvasWindowId(selected) : name) as AppId;
    if (!installed(key)) return;
    if (key === desktopApp) placeDesktop();
    if (!mobile) { desktopAppFocused.current = true; setFront(false); }
    if (key === 'canvas' || key === 'chats')
      assign((prev) => ({ ...prev, [key]: source }));
    if (isCanvasWindowId(key) && selected) {
      const hit = originThread?.turns.find((x) => x.id === selected);
      setCanvasOriginMeta((prev) => ({
        ...prev,
        [key]: {
          chatId: originThread.chat.id,
          leaf: (!mobile && source === 'second' && other && splitLeaf ? splitLeaf : originThread.chat.leaf) || undefined,
          title: hit ? titleOfHtml(hit.content, 'Canvas') : prev[key]?.title || 'Canvas',
        },
      }));
      setCanvasOriginThreads((prev) => ({ ...prev, [key]: originThread }));
    }
    if (key === 'canvas' && selected) setCanvas(selected);
    if (mobile) {
      if (sheet !== 'peek') {
        mobileReturnToChat.current = name === 'canvas' ? key : null;
        setSheet('peek');
      } else if (mobileReturnToChat.current && mobileReturnToChat.current !== key) {
        mobileReturnToChat.current = null;
      }
    }
    windows((prev) => {
      const existing = prev.find((w) => w.id === key);
      const defaultW =
        key === 'models'
          ? 530
          : key === 'settings'
            ? 620
            : key === 'plan'
              ? 880
              : key === 'media'
                ? 700
                : 640;
      const defaultH = key === 'plan' ? 740 : key === 'media' ? 720 : key === 'themes' ? 740 : key === 'settings' ? 650 : 540;
      const w = mobile ? defaultW : Math.min(wide - 24, defaultW);
      const h = mobile ? defaultH : Math.min(innerHeight - 68, defaultH);
      const offset = (prev.length % 6) * 24;
      return [
        ...prev.filter((w) => w.id !== key),
        {
          id: key,
          rect: {
            x: mobile ? 20 + offset : Math.max(6, Math.min(20 + offset, wide - w - 6)),
            y: mobile ? 22 + offset : Math.max(6, Math.min(22 + offset, innerHeight - h - 60)),
            w,
            h,
          },
          ...existing,
          hidden: false,
        },
      ];
    });
  }
  const tile = (mode: 1 | 2 | 3 | 'grid4') => {
    popup('');
    const visible = wins.filter((w) => !w.hidden);
    const rects = gridRects(visible.length, wide, innerHeight - 60, mode);
    let i = 0;
    windows(
      wins.map((w) => {
        if (w.hidden) return w;
        const rect = rects[i++];
        return {
          ...w,
          restore: w.restore || w.rect,
          maximized: undefined,
          rect,
        };
      }),
    );
  };
  async function uploadPickedScreenshot(file: File) {
    if (shooting) return;
    setShooting(true);
    try {
      const saved = await uploadScreenshotBlob(file, file.name || undefined);
      await refresh();
      notify({ app: 'files', text: 'Saved ' + saved.name + ' to files/ · Open Files' });
    } catch (err) {
      errorOf(err);
    } finally {
      setShooting(false);
    }
  }
  async function takeScreenshot() {
    if (shooting) return;
    if (!canCaptureScreen()) {
      popup('');
      shotInput.current?.click();
      return;
    }
    setShooting(true);
    popup('');
    notify(undefined);
    try {
      const saved = await captureScreenToFiles();
      if (saved) {
        await refresh();
        notify({ app: 'files', text: 'Saved ' + saved.name + ' to files/ · Open Files' });
      }
    } catch (err) {
      errorOf(err);
    } finally {
      setShooting(false);
    }
  }
  const compareThread = !mobile && owner==='second' && otherThread ? otherThread : thread;
  const compareChat = compareThread.chat.id;
  // A model test stays armed only in Studio. Dialogue and Chat always
  // address the individual model displayed on the active device.
  const primaryView = sceneOwner || (mobile ? sheet==='compact' : chatMode==='compact') ? 'dialogue' : reader;
  // Opening Themes on a phone puts the sheet in Peek, hiding Dialogue.
  // Capture the view Chat would bring back, even with Themes in front.
  const currentPresentation: DesktopPresentation = {
    mode: (mobile ? sheet === 'peek' && lastSheetRef.current === 'compact'
      : !chatOpen && lastChatModeRef.current === 'compact') ? 'dialogue' : primaryView,
    desktopApp: desktopApp ? desktopApp as `vault-${string}` : null,
  };
  const currentWindows = wins.filter(w => w.id !== 'settings' && w.id !== 'themes')
    .map(w => ({ id: w.id, rect: w.rect, hidden: Boolean(w.hidden) }));
  const roomVisit = roomVisitEpochRef.current;
  function restoreLayout(list: SavedWindowRect[], presentation?: DesktopPresentation) {
    const current = latestArrangementStateRef.current;
    if (roomVisit !== roomVisitEpochRef.current || current.roomId !== rid || current.id !== id)
      return 'Layout skipped because the active conversation changed.';
    const allowed = new Set(current.ids.filter(key => key !== 'settings' && key !== 'themes' && !(current.paused && key.startsWith('vault-'))));
    for (const win of current.wins) if (isCanvasWindowId(win.id)) allowed.add(win.id);
    let notice = '';
    const target = presentation?.desktopApp;
    const background = target && allowed.has(target) ? target : undefined;
    const keepSplit = !!current.other && presentation?.mode === 'dialogue';
    if (presentation) {
      setDesktopPlacement(background);
      if (presentation.missing || (target && !background)) notice = 'Desktop app unavailable. Using the regular desktop.';
      if (keepSplit) notice += ' Close split view to use Dialogue.';
      else showPresentation(presentation.mode);
      setSceneOwner('');
      setFront(true);
      desktopAppFocused.current = false;
      mobileReturnToChat.current = null;
      popup('');
    }
    const docked = !floating && (keepSplit || (presentation ? presentation.mode !== 'dialogue' : reserved));
    const space = innerWidth - current.width - 24 - (current.other ? 376 : 0);
    const available = docked && space > 325 ? space : innerWidth;
    const restored = normalizeWindowArrangement({ wins: list }, allowed, innerWidth, innerHeight, available).wins
      .map(w => ({ id: w.id as AppId, rect: w.rect, hidden: !!w.hidden || w.id === background || !!(current.mobile && background) }));
    // Keep every live editor and iframe mounted, including windows opened
    // since this snapshot was saved. Older layouts leave Settings in front.
    windows(prev => [
      ...prev.filter(w => w.id !== 'settings' && w.id !== 'themes' && !restored.some(r => r.id === w.id)).map(w => ({ ...w, hidden: true })),
      ...restored,
      ...prev.filter(w => w.id === 'settings' || w.id === 'themes').map(w => presentation ? { ...w, hidden: true } : w),
    ]);
    return notice.trim();
  }
  const layoutHistory = { room: rid, chatId: id, revision: historyRevision, act, currentWindows, currentPresentation,
    onRestoreWindows(list: SavedWindowRect[], presentation?: DesktopPresentation) {
      const message = restoreLayout(list, presentation);
      if (message) notify({ text: message });
    },
  };
  const checked = lineups[compareChat] ?? (choice ? [choice.id] : []);
  function selectModels(ids: string[]) {
    setFollowLoaded(false);
    setLineups((prev) => {
      const next = { ...prev };
      if (ids.length > 1) next[compareChat] = ids;
      else delete next[compareChat];
      return next;
    });
    if (ids.length > 1) {
      if (!mobile && owner === 'second' && otherThread) setSecondaryReader('studio');
      else showPresentation('studio');
      setFront(true);
    }
    if (ids.length < 2 || !choice) setModel(ids[0] || '');
  }
  const extending = compareThread.comparisons?.find((group) => pop === 'compare:' + group.id);
  const promotingTurn = pop.startsWith('compareTurn:')
    ? compareThread.turns.find((t) => t.id === pop.slice('compareTurn:'.length))
    : undefined;
  const compareTarget: CompareTarget | undefined =
    extending || promotingTurn
      ? { comparison: extending, turn: promotingTurn, seed: compareSeed }
      : undefined;
  const catalog = new Map(choices.map((item) => [item.id, item]));
  const testTune = pop.startsWith('testTune:') ? catalog.get(pop.slice('testTune:'.length)) : undefined;
  function candidateProfile(entry: string | CompareDraftEntry,target=compareThread) {
    const ref = typeof entry === 'string' ? entry : entry.choiceId;
    const item = catalog.get(ref);
    if (!item) throw Error('A selected model is unavailable. Check your choices in Switch model.');
    const effectiveTuning =
      typeof entry === 'string' || !entry.tuning
        ? tuningOf(item,target)
        : tuningFor(item.provider, entry.tuning, item.capacity);
    return {
      ...profile(item.baseRef, effectiveTuning, item.capacity),
      provider: item.provider,
      preset: typeof entry === 'string' || !entry.tuning ? item.custom?.id : undefined,
      updated: typeof entry === 'string' || !entry.tuning ? item.custom?.updated : undefined,
      ...(typeof entry !== 'string' && entry.variant ? { variant: entry.variant } : {}),
    ...(typeof entry !== 'string' && entry.extension ? { extension: entry.extension } : {}),
      ...(typeof entry !== 'string' && entry.label ? { label: entry.label } : {}),
      ...(typeof entry !== 'string' && entry.tuning ? { tuning: effectiveTuning } : {}),
      pre: prefs.instructions,
      post: prefs.post,
    };
  }
  // Capture the pane and destination at submission, before reading an
  // attachment or waiting on the host. A later navigation never owns this send.
  async function requestReply(t: Thread, type: 'compare'|'generate', input: object,
    useDraft: boolean, advance: boolean, trigger?:Trigger, valid?:()=>boolean) {
    const { chat } = t;
    const key = draftKey(chat.id, chat.leaf);
    const draft = useDraft ? drafts.source.get(key) : undefined;
    const message = withChatFiles(draft?.text ?? '', draft?.files);
    if (useDraft && !message.trim() && !draft?.image) throw Error('Write a message or attach a file.');
    const secondary = t === otherThread;
    const preview = secondary ? secondPreview : firstPreview;
    const pinned = secondary && !!splitLeaf;
    const shared = threads[chat.id];
    if (pinned && !shared) throw Error('Wait for this conversation to finish loading.');
    const branchOrigin = preview.origin || pinned
      ? { ...(preview.origin || selection(shared)), split: pinned } : undefined;
    const nav = secondaryNavigation.current;
    const cursor = localCursorInvalidationRef.current;
    if (draft) drafts.begin(key, draft);
    try {
      alert('');
      if (!trigger && !secondary) initiative.cancel();
      if (trigger) await flushInteraction(trigger);
      await flushSelections(chat.id);
      if (valid && !valid()) return;
      const workspace=type==='generate'&&(useDraft||trigger)&&!branchOrigin&&!secondary ? snapshotWorkspace(chat,true,trigger) : undefined;
      if (trigger && !workspace) return;
      const response = await api<{leaf?: string; parent?: string; comparison?: string}>(type, {
        workspace,trigger,
        ...input, chat: chat.id, ...selection(t), branchOrigin, includeTarget: true,
        ...(draft && {
          text: message.trim() ? message : 'Describe this image.',
          image: draft.image ? await imageData(draft.image) : undefined,
        }),
      });
      acceptWorkspace(workspace?.request,response.leaf);
      if (draft) drafts.accepted(key, draft, response.leaf && draftKey(chat.id,response.leaf));
      if (pinned && advance && response.leaf && nav === secondaryNavigation.current &&
          cursor === localCursorInvalidationRef.current && latestArrangementStateRef.current.splitLeaf === splitLeaf) {
        ++splitRead.current;
        splitReply.current = { ...response, chat: chat.id, leaf: response.leaf };
        setSplitLeaf(response.leaf);
        setSplitThread(undefined);
      }
      // A lost refresh after acceptance must not re-offer a sent draft.
      await Promise.all([load(chat.id), refresh()]).catch(errorOf);
      if (advance) preview.finish();
    } catch (error) {
      if (draft) drafts.cancel(key);
      throw error;
    }
  }
  async function runModels(
    t: Thread,
    entries: CompareDraftEntry[],
    target?: CompareTarget,
    repeats = 1,
    stage = false,
    speakerId?: string,
  ) {
    const selected = entries.map(entry=>candidateProfile(entry,t));
    const add = target?.comparison;
    const turn = target?.turn;

    await requestReply(t, 'compare', {
      profiles: selected,
      speakerId,
      ...(stage ? { stage: true } : {}),
      ...(add
        ? { comparison: add.id, count: add.candidates.length, repeats }
        : turn
          ? { turn: turn.id, repeats }
          : {}),
    }, !add && !turn, !add && !turn);
  }
  const profileFor = (target:Thread) => ({
    ...profile(choice ? choice.baseRef : '', choice?tuningOf(choice,target):tune, choice?.capacity),
    provider: engine,
    preset: choice?.custom?.id,
    pre: prefs.instructions,
    post: prefs.post,
  });
  const requestProfile=profileFor(thread);
  const app = (key: AppId | 'appearance', sheetMode = '') => {
    const savedApp = key !== 'appearance' && vault.get(key);
    if (savedApp) {
      const win = wins.find(w => w.id === key);
      const boundChat = savedApp.chatId ? chats.find(c => c.id === savedApp.chatId) : undefined;
      const appChatId = boundChat?.id || id;
      // Browsing a regenerated answer is a local preview. Running apps
      // keep their state on the selected path until that selection changes.
      const selectedThread = threads[id];
      return <StandaloneApp key={savedApp.id+':'+savedApp.version}
        onFollowing={leaf=>{appViewer.current = {app:key,leaf};}}
        choices={choices} preferred={choice?.id} connections={data.connections}
        apps={room.vaultApps || []} rooms={data.rooms.map(r => ({ id: r.id, name: r.card.name }))} launch={id=>open('vault-'+id)}
        app={savedApp} chat={selectedThread.chat} boundChat={boundChat} roomChats={chats}
        openChat={cid=>void openChatIntent(cid,room.id)}
        profile={profileFor(threads[appChatId] || selectedThread)} model={modelName}
        paused={!data.installedApps?.some(a=>a.id==='builtin-canvas' && !a.paused)}
        busy={data.jobs.some(j=>j.chat===appChatId && j.status==='running')}
        canFollow={boundChat ? !!boundChat.leaf : selectedThread.turns.some(t=>t.id===selectedThread.chat.leaf && !!t.parent && t.role==='assistant')}
        fullscreen={!!win?.fullscreen}
        setFullscreen={v=>patch(key,{fullscreen:v})}
        desktop={desktopApp===key}
        onUseDesktop={()=>placeDesktop(key)}
        menuOpen={!!appMenus[key]}
        setMenuOpen={v=>setAppMenus(prev=>({...prev,[key]:v}))}
        onAlertChange={v=>setAppAlerts(prev=>prev[key]===v?prev:{...prev,[key]:v})}
        onDeleted={title=>{close(key);notify({text:'Moved "'+title+'" to Trash. Restore from Canvas → Trash.'});}}
        onRemoved={title=>{close(key);notify({text:'Removed "'+title+'" from this room.'});}}
        sync={(cid)=>Promise.all([load(id),...(cid && cid!==id ? [load(cid)] : []),refresh()])} />;
    }
    if (key !== 'appearance' && isCanvasWindowId(key)) {
      const turnId = canvasTurnFromWindowId(key);
      const pinnedThread = resolveCanvasThread(key, turnId) || threads[id];
      const activeCanvas = canvasOnPath(pinnedThread,turnId);
      return (
        <Canvas
          key={key}
          roomId={room.id}
          selected={activeCanvas?.id || turnId}
          pinned
          onFullscreen={()=>patch(key,{fullscreen:true})}
          menuOpen={!!appMenus[key]}
          libraryRevision={room.vaultApps?.map((a) => a.id + ':' + a.version).join(',')}
          thread={pinnedThread}
          readOnly={pinnedThread.chat.leaf!==threads[pinnedThread.chat.id]?.chat.leaf}
          character={room.card.name}
          act={act}
          profile={requestProfile}
          model={modelName}
          installedApps={data.installedApps || []}
          onOpenApp={(appId) => open('vault-' + appId)}
          onCloseWindow={() => close(key)}
          busy={data.jobs.some((job) => job.chat === pinnedThread.chat.id && job.status === 'running')}
        />
      );
    }
    switch (key) {
      case 'rooms':
        return (
          <Characters
            personas={data.personas || []}
            basePersona={data.basePersona}
            chat={thread.chat}
            active={room.id}
            rooms={data.rooms}
            trash={data.trashedRooms || []}
            enter={enter}
            act={act}
          />
        );
      case 'models':
        return (
          <Models
            preview={{ room, thread, installedApps: data.installedApps || [], drafts: drafts.source, requestProfile }}
            stars={modelStars}
            stats={data.modelStats || []}
            connections={data.connections}
            customModels={data.customModels || []}
            profiles={profiles}
            saveModelTuning={(ref, eng, t) =>
              setProfiles((prev) => ({ ...prev, [ref]: tuningFor(eng, t) }))
            }
            act={act}
            model={model}
            swapStates={swapStates}
            onSwapLoad={loadSwapModel}
            onSwapUnload={unloadSwapModel}
            pick={(ref) => pickChatModel(ref)}
          />
        );
      case 'llamaswap':
        return (
          <LlamaSwapApp
            key={swapTab.seq}
            initialPage={swapTab.page}
            initialConnection={swapTab.connection}
            openModels={() => open('models')}
          />
        );
      case 'chats':
        return (
          <History
            character={room.card.name}
            key={managed.chat.id}
            trash={data.trashedChats?.filter(item=>item.room===room.id)}
            close={() => {
              patch('chats', { hidden: true });
              showSheet();
              setChatOpen(true);
            }}
            chats={chats}
            thread={managed}
            snapshots={threads}
            read={key => load(key)}
            jobs={data.jobs}
            profileFor={profileFor}
            choose={(key) => second ? choose(key, rid, true) : openChatIntent(key, rid)}
            inspectAct={act}
            openSplit={!mobile ? (chatId, turnId) => void openSplitBranch(chatId, turnId) : undefined}
            act={second ? secondAct : act}
          />
        );
      case 'media':
        return (
          <MediaStudio
            key={room.id}
            header={mediaHeader}
            reactions={data.reactions?.filter(r=>r.room===room.id)}
            reduced={prefs.reduced}
            requestedDraft={requestedDraft}
            room={room}
            comfy={data.comfy || { url: '', workflows: [], jobs: [] }}
            media={data.media || []}
            connections={data.connections}
            diagnostics={data.diagnostics}
            defaultModel={choice ? { connectionId: choice.connectionId, modelId: choice.baseModel } : undefined}
            refresh={refresh}
            act={act}
          />
        );
      case 'diagnostics':
        return <DeviceChecks recording={recording} start={()=>{recordDevice();setRecording(true);}} stop={stopRecording}/>;
      case 'system':
        return <Monitor jobs={data.jobs} routers={swapSummary.connections}
          openRuntime={!hasLlamaSwap || hidden.includes('llamaswap') ? undefined : connection => {
            setSwapTab(prev => ({ page: 0, seq: prev.seq + 1, connection }));
            open('llamaswap');
          }}
          openModels={hidden.includes('models') ? undefined : () => open('models')} />;
      case 'plan':
        return <ProjectPlan room={room} refresh={refresh} launch={id => open('vault-' + id)} />;
      case 'agents':
        return <Agents mobile={mobile}/>;
      case 'ovis':
        return (
          <Ovis
            onClose={mobile ? () => close('ovis') : undefined}
            onQuota={setOvisQuota}
          />
        );
      case 'pi':
        return (
          <PiAgent
            onTask={mobile ? setPiTask : undefined}
            rooms={data.rooms}
            activeRoomId={room.id}
            choices={choices}
            preferred={choice?.id}
            connections={data.connections}
            profiles={profiles}
            openModels={() => open('models')}
            onOpenApp={(appId) => open('vault-' + appId)}
            refresh={refresh}
          />
        );
      case 'canvas':
        return <Canvas roomId={room.id} selected={canvas} onFullscreen={()=>patch('canvas',{fullscreen:true})}
          readOnly={canvasThread.chat.leaf!==threads[canvasThread.chat.id]?.chat.leaf}
          libraryRevision={room.vaultApps?.map(a=>a.id+':'+a.version).join(',')} thread={canvasThread} character={room.card.name} act={act} profile={profileFor(canvasThread)} model={modelName}
          installedApps={data.installedApps || []}
          onOpenApp={appId=>open('vault-'+appId)}
          roomApps={room.vaultApps?.filter(app => !hidden.includes(`vault-${app.id}` as const))}
          onOpenChat={() => {
            if (mobile) setSheet('full');
            else {
              desktopAppFocused.current = false;
              setFront(true);
              setChatOpen(true);
            }
          }}
          onOpenPi={hidden.includes('pi') || document.documentElement.hasAttribute('data-demo') ? undefined : () => open('pi')}
          onPopOut={!mobile ? (turnId) => open('canvas:' + turnId, appOwners.canvas || '') : undefined}
          busy={data.jobs.some(job=>job.chat===canvasThread.chat.id && job.status==='running')} />;
      case 'lorebooks':
        return <Lorebooks key={room.id} data={data} chat={thread.chat}
          refresh={async () => { await Promise.all([refresh(), load(id), ...(other ? [load(other)] : [])]); }}/>;
      case 'files':
        return <Files revision={data.filesRevision} room={room} chat={chat}
          shareUnavailable={pausedApps(data.installedApps).files ? 'Shared Files is paused in Apps & Jobs.' :
            room.group ? 'Open a one-to-one chat to share this file.' :
            primaryView==='studio' && !!lineups[id] ? 'Choose a single model to share this file.' :
            !modelName || (choice?.supported && !choice.supported.includes('tools'))
              ? 'Choose a chat model that supports tools to share this file.' : ''}
          refresh={refreshLatest} launch={id=>open('vault-'+id)}/>;
      case 'notes':
        return (
          <Notes
            roomName={room.card.name}
            key={room.id}
            drafts={noteDrafts.forRoom(room.id)}
            notes={data.notes.filter((n) => n.room === room.id)}
            trash={data.trashedNotes?.filter(n=>n.room===room.id)}
            room={room.id}
            refresh={refresh}
          />
        );
      case 'settings': {
        return (
          <Settings
            access={{character:room, chat, chats, refresh, thread, model:modelName, supported:choice?.supported, comparing:primaryView==='studio' && !!lineups[id],
              choices, connections:data.connections,
              diagnostics:data.diagnostics, hordeBase:data.comfy?.horde?.baseUrl,
              installedApps:data.installedApps || [],
              notes:data.notes.filter(n=>n.room===room.id)}}
            installedApps={data.installedApps || []}
            activeJobs={data.activeJobs || []}
            eventRules={data.eventRules || []}
            eventRuleRuns={data.eventRuleRuns || []}
            room={room.card.name}
            visibility={{
              roomHidden,
              roomRevision: roomVisibility?.revision || 'initial',
              chat: chatVisibility,
            }}
            prefs={prefs}
            save={setPrefs}
            open={open}
          />
        );
      }
      case 'themes': {
        const themeLook = resolved.scopeLook(themeScope) as Look;
        const themeChrome = resolved.scopeTheme(themeScope) as Chrome;
        const ownTheme = (optimisticAppear[scopeKeyOf(themeScope)] ?? serverEntryFor(themeScope)?.data)?.theme as Partial<Chrome> | undefined;
        const flushAppearance = () => Promise.all([
          appearQueue.current.get('room:'+rid),
          themeScope==='chat' && id ? appearQueue.current.get('chat:'+id) : undefined,
        ]);
        return (
          <Theme
            roomName={room.card.name}
            chatOverride={themeScope==='room' && showChatLook && !!id && !!data.desktopAppearances?.chats?.[id]?.data.theme}
            open={open}
            look={themeLook}
            update={(next) => {
              const delta = diffLook(themeLook, next);
              if (delta) saveScopedAppearance(themeScope, { look: delta });
            }}
            theme={themeChrome}
            accent={themeScope === 'chat' ? glass.accent : themeLook.autoTint ? glass.accent : themeLook.accent}
            windows={ids.map(id => ({ id, title: appTitle(id) }))}
            ownMaterial={ownTheme?.material}
            setMaterial={material=>saveScopedAppearance(themeScope,material
              ? materialReset(themeChrome,themeLook,material,themeLibrary)
              : {theme:{material:null,css:null}})}
            setCSS={css=>saveScopedAppearance(themeScope,{theme:{css}})}
            cssOverride={ownTheme?.css!=null}
            editorKey={scopeKeyOf(themeScope)}
            overrides={ownTheme?.surfaces}
            setSurface={(target, style) => saveScopedAppearance(themeScope, { theme: { surfaces: { [target]: style } } })}
            applyBoth={(nextTheme, nextLook) => {
              saveScopedAppearance(themeScope, {
                theme: nextTheme,
                look: { accent: nextLook.accent, autoTint: nextLook.autoTint },
              });
            }}
            hasDefaultTheme={Boolean(
              (data.desktopAppearances?.global?.data?.look &&
                Object.keys(data.desktopAppearances.global.data.look).length > 0) ||
                (data.desktopAppearances?.global?.data?.theme &&
                  Object.keys(data.desktopAppearances.global.data.theme).length > 0),
            )}
            onSaveDefaultTheme={
              rid
                ? async () => {
                    const scope = themeScope === 'chat' && id ? 'chat' : 'room';
                    await flushAppearance();
                    const baseLook = fromBloom && room?.original?.look ? room.original.look : undefined;
                    const hasRoomEntry = Boolean(
                      data.desktopAppearances?.rooms?.[rid] || optimisticAppear['room:' + rid],
                    );
                    const legacyLook = !hasRoomEntry ? looks[appearanceKey] : undefined;
                    const legacyTheme = !hasRoomEntry ? surfaces[rid] : undefined;
                    const snapshot =
                      baseLook || legacyLook || legacyTheme
                        ? {
                            ...(baseLook ? { baseLook: { ...baseLook } } : {}),
                            ...(legacyLook ? { look: { ...legacyLook } } : {}),
                            ...(legacyTheme ? { theme: { ...legacyTheme } } : {}),
                          }
                        : undefined;
                    const res = await act('desktopSaveDefaultTheme', {
                      sourceScope: scope,
                      room: rid,
                      chat: id || undefined,
                      expectedRevision: data.desktopAppearances?.global?.revision ?? null,
                      ...(snapshot ? { snapshot } : {}),
                    });
                    if (res) {
                      notify({
                        text: (res as { empty?: boolean }).empty
                          ? 'Already using Bloom Auto defaults — customize a theme first to save as default.'
                          : 'Saved as Bloom default theme. Existing room and chat overrides stay intact.',
                      });
                    }
                  }
                : undefined
            }
            onResetDefaultTheme={async () => {
              const res = await act('desktopResetDefaultTheme', {
                expectedRevision: data.desktopAppearances?.global?.revision ?? null,
              });
              if (res) notify({ text: 'Bloom default theme reset to Auto.' });
            }}
            configs={data.desktopConfigs?.[room.id] || []}
            desktopTitle={key => vault.get(key)?.title || 'App unavailable'}
            onSaveConfig={async (name) => {
              if (!rid) return false;
              try {
                await flushAppearance();
                const res = await api<{ updated?: boolean }>('desktopConfigSave', {
                  room: rid,
                  chat: id || undefined,
                  scope: themeScope === 'chat' && id ? 'chat' : 'room',
                  name,
                  expectedUpdated: data.desktopConfigs?.[room.id]?.find(cfg => cfg.name === name)?.updatedAt ?? null,
                  windows: currentWindows,
                  presentation: currentPresentation,
                });
                await refresh();
                notify({ text: res?.updated ? `Updated desktop "${name}".` : `Saved desktop "${name}".` });
                return true;
              } catch (e: unknown) {
                notify({ text: e instanceof Error ? e.message : 'Could not save desktop.' });
                return false;
              }
            }}
            onApplyConfig={async (config, styleOnly=false) => {
              try {
                await flushAppearance();
                const result = await api<{ windows?: SavedWindowRect[]; presentation?: DesktopPresentation }>('desktopConfigApply', {
                  id: config.id, styleOnly,
                  expectedUpdated: config.updatedAt,
                  room: room.id,
                  chat: id,
                  scope: themeScope,
                  currentWindows,
                  currentPresentation,
                });
                const notice = result.windows && restoreLayout(result.windows, result.presentation);
                await refresh();
                notify({ text: styleOnly ? `Applied style “${config.name}”.` : notice || `Restored "${config.name}".` });
                return true;
              } catch (e: unknown) {
                notify({ text: e instanceof Error ? e.message : 'Could not restore desktop.' });
                return false;
              }
            }}
            onDeleteConfig={async (cfgId) => {
              if (!rid) return false;
              const targetName = (data.desktopConfigs?.[room.id] || []).find((c) => c.id === cfgId)?.name;
              try {
                await api('desktopConfigDelete', { id: cfgId, room: rid });
                await refresh();
                notify({ text: targetName ? `Deleted desktop "${targetName}".` : 'Deleted saved desktop.' });
                return true;
              } catch (e: unknown) {
                notify({ text: e instanceof Error ? e.message : 'Could not delete desktop.' });
                return false;
              }
            }}
            scopeInfo={makeScopeInfo(themeScope, setThemeScope)}
            historyProps={layoutHistory}
          />
        );
      }
      case 'appearance': {
        const appLook = resolved.scopeLook(appearanceScope) as Look;
        return (
          <Appearance
            glass={resolved.scopeTheme(appearanceScope).material==='glass'}
            nativeChat={primaryView === 'chat' && !resolved.scopeTheme(appearanceScope).css}
            mobile={mobile}
            frameView={view as 'desktop' | 'mobile'}
            look={appLook}
            textSize={textSize}
            accent={appearanceScope === 'chat' ? glass.accent : appLook.autoTint ? glass.accent : appLook.accent}
            fonts={data.fonts || []}
            uploadFont={async (file) => {
              const added = await api<CustomFont>('font-upload?name=' + encodeURIComponent(file.name), file);
              await refresh();
              return added;
            }}
            set={(next) => {
              const delta = diffLook(appLook, next);
              if (delta) saveScopedAppearance(appearanceScope, { look: delta });
            }}
            scopeInfo={makeScopeInfo(appearanceScope, setAppearanceScope)}
            decoration={resolved.decoration as { source: 'chat' | 'room'; url: string; revision: string } | null}
            reducedMotion={prefs.reduced}
            clearDecoration={
              resolved.decoration
                ? () =>
                    void act('desktopDecoration', {
                      scope: resolved.decoration!.source,
                      room: rid,
                      ...(resolved.decoration!.source === 'chat' ? { chat: id } : {}),
                      html: '',
                    })
                : undefined
            }
          />
        );
      }
    }
  };
  function exitSplit(fromEffect = false) {
    const cur = latestArrangementStateRef.current;
    ++secondaryNavigation.current;
    ++localCursorInvalidationRef.current;
    wasSplitRef.current = false;
    splitBaselineRef.current.clear();
    splitEditedWinsRef.current.clear();
    if (cur.owner === 'second') popup('');
    const saved = readSavedArrangement(cur.arrangements, 'room:' + cur.roomId);
    if (fromEffect) pendingSplitExitRef.current = true;
    if (saved) {
      const nextChatOpen = typeof saved.chatOpen === 'boolean' ? saved.chatOpen : true;
      const restoreRight = nextChatOpen && !saved.chatFrames?.[0] ? cur.width + 24 : 0;
      const restoreWide = innerWidth - restoreRight > 325 ? innerWidth - restoreRight : innerWidth;
      const normalized = normalizeWindowArrangement(saved, cur.ids, innerWidth, innerHeight, restoreWide);
      // Leaving a second pane changes the available space, never which apps exist.
      const nextWins = cur.wins.map(w => {
        const placement = normalized.wins.find(item=>item.id===w.id);
        return placement ? {...w,rect:placement.rect,restore:placement.restore,maximized:placement.maximized} : w;
      });
      if (cur.id) {
        suppressedSnapRef.current = {
          chatId: cur.id,
          sig: JSON.stringify(
            serializeWindowArrangement(nextWins, normalized.chatFrames.slice(0, 1), nextChatOpen),
          ),
        };
      }
      windows(nextWins);
      desktop.restore(normalized.chatFrames);
      setChatOpen(nextChatOpen);
    } else {
      if (cur.id) {
        suppressedSnapRef.current = {
          chatId: cur.id,
          sig: JSON.stringify(serializeWindowArrangement(cur.wins, [], true)),
        };
      }
      desktop.reset();
      setChatOpen(true);
    }
    setSplit('');
    splitRead.current++;
    setSplitLeaf('');
    setSplitThread(undefined);
  }
  async function toggleSplit() {
    if (other) {
      exitSplit();
      return;
    }
    if (chatMode === 'compact') showPresentation(reader);
    if (splitCreatingRef.current !== null) return;
    const token = ++secondaryNavigation.current;
    const originRoom = latestArrangementStateRef.current.roomId;
    const next = chats.find((c) => c.id !== id);
    if (next) {
      desktop.reset();
      setChatOpen(true);
      setSplit(next.id);
    } else {
      splitCreatingRef.current = token;
      try {
        const r = await api('new', { room: originRoom });
        // The new-chat event can supersede our read. Opening against the
        // previous list would make the missing-chat effect close this pane.
        await refreshLatest();
        if (
          secondaryNavigation.current === token &&
          latestArrangementStateRef.current.roomId === originRoom &&
          r.chat
        ) {
          desktop.reset();
          setChatOpen(true);
          setSplit(r.chat);
        }
      } catch (e) {
        if (secondaryNavigation.current === token) errorOf(e);
      } finally {
        if (splitCreatingRef.current === token) splitCreatingRef.current = null;
      }
    }
  }
  function pane(t: Thread, secondary = false) {
    const key = t.chat.id;
    const paneTabs = secondary
      ? Array.from(new Set([key, ...tabs.filter((k) => k !== id)]))
      : tabs.filter((k) => mobile || splitLeaf || k !== other);
    const selectTab = (k: string) => secondary ? choose(k, rid, true) : openChatIntent(k, rid);
    const closeTab = async (closing: string) => {
      const next = paneTabs.find(k => k !== closing);
      if (!next || !(await selectTab(next))) return;
      // Normal navigation remembers the chat we left. Only dismiss it after a successful switch.
      setOpened(prev => ({ ...prev, [rid]: (prev[rid] || []).filter(k => k !== closing) }));
    };
    const layout = secondary ? secondaryReader : primaryView;
    const destination = draftKey(key, t.chat.leaf);
    const preview = secondary ? secondPreview : firstPreview;
    const tune=choice?tuningOf(choice,t):tuningFor(engine,undefined);
    const paneProfile=profileFor(t);
    const regens = regenCounts[key] ?? 1;
    const paneJob = data!.jobs.find((j) => j.chat === key);
    const running = paneJob?.status === 'running';
    const swapId = paneJob?.queue?.waiting ? undefined : running ? paneJob.connection : selectedApi?.id;
    const swapTarget = running ? paneJob.model : choice?.baseModel;
    const swapConn = swapSummary.connections.find((c) => c.id === swapId);
    const activeSwapModel = swapConn?.models.find(
      (m) => m.id === swapTarget && (m.state === 'starting' || m.state === 'stopping'),
    );
    const paneTargetTurn = paneJob?.target
      ? t.turns.find((turn) => turn.id === paneJob.target)
      : undefined;
    const awaitingColdLoad =
      paneJob?.status === 'running' &&
      !!swapConn &&
      !paneTargetTurn?.content &&
      !paneTargetTurn?.thought &&
      !swapConn?.models.some((m) => m.id === paneJob.model && m.state === 'ready');
    if (paneJob?.status === 'running' && !paneJob.queue?.waiting && !jobStartedAt.current.has(paneJob.id)) {
      jobStartedAt.current.set(paneJob.id, Date.now());
    }
    const swapLoadingModel = activeSwapModel
      ? {
          model: activeSwapModel.id,
          stopping: activeSwapModel.state === 'stopping',
          since: activeSwapModel.since || Date.now(),
        }
      : awaitingColdLoad && paneJob
        ? {
            model: paneJob.model,
            estimated: true,
            since: jobStartedAt.current.get(paneJob.id) || Date.now(),
          }
        : undefined;
    const swapStrip =
      swapConn
        ? {
            ready: swapConn.models.some((m) => m.id === swapTarget && m.state === 'ready'),
            loading: swapLoadingModel,
            error: swapConn.lastError?.model === swapTarget ? swapConn.lastError ?? undefined : undefined,
            onLogs: () => openLlamaSwapLogs(swapConn.id),
            onStopSwap: activeSwapModel?.state === 'starting'
              ? () => unloadSwapModel(swapConn.id, activeSwapModel.id)
              : undefined,
            onDismissError: swapConn?.lastError
              ? () => {
                  void api('llamaswap/dismiss-error', { id: swapConn.id }).catch(() => {});
                }
              : undefined,
          }
        : undefined;
    // A reference pane can have a different background from the active desktop.
    const paneWall = secondary && t.liveView?.scene
      ? resolveDesktopAppearance({ data, room, chatId: t.chat.id, view, localLook: looks[appearanceKey], localSurface: surfaces[rid] }).wallpaper
      : resolved.wallpaper;
    return (
      <ChatPane
        initiative={!secondary && !room?.group ? initiative : undefined}
        streams={streams}
        nativeGlass={theme.material === 'glass' && !customStyle}
        overApp={mobile && !!active}
        onHideDialogue={sceneOwner && !secondary ? ()=>setSceneOwner('') : undefined}
        layout={layout}
        setLayout={(mode:PresentationMode)=>{
          if (secondary) { if(mode!=='dialogue') setSecondaryReader(mode); return; }
          showPresentation(mode);
          setFront(true);
        }}
        placement={floating?'float':dock}
        moveChat={(side:Placement)=>{
          if(side==='float')desktop.detach();
          else{setDock(side); desktop.reset();}
          setFront(true);
        }}
        wallpaper={paneWall.live ? '' : paneWall.url}
        key={rid + (secondary ? 'second' : 'first')}
        frame={desktop.frame(secondary ? 1 : 0)}
        owner={secondary ? 'second' : 'first'}
        room={room!}
        rooms={data!.rooms}
        thread={t}
        previewReply={preview.previewReply}
        previewLoading={preview.loading}
        previewing={!!preview.thread}
        originLeaf={(secondary ? baseOther : threads[key])?.chat.leaf}
        pageSize={prefs.pageSize ?? 50}
        hydrateTurns={(ids) =>
          hydrateTurns(key, ids, t.chat.leaf, secondary && !!splitLeaf, preview.thread ? preview : undefined)
        }
        installedApps={data?.installedApps || []}
        models={layout==='studio' ? lineups[key] : undefined}
        regens={regens}
        setRegens={(value) => setRegenCounts(prev => ({ ...prev, [key]: value }))}
        testModels={async (entries, add, count, speakerId) => {
          try {
            await runModels(t, entries, add ? { comparison: add } : undefined, count ?? (add ? regens : 1), false, speakerId);
            return true;
          } catch (e) {
            errorOf(e);
            return false;
          }
        }}
        tweakComparison={(group, item) => {
          const ref = modelRef(item) || (item.connection && item.model ? item.connection + ':' + item.model : '');
          const base = catalog.get(ref);
          setCompareSeed({
            choiceId: base?.id || ref,
            tuning: item.tuning || (base ? tuningOf(base,t) : undefined),
            label: '',
            ...(item.extension ? { extension: item.extension } : {}),
          });
          attachTo(secondary ? 'second' : 'first');
          popup('compare:' + group.id);
        }}
        saveComparisonSetup={async (item, mode, name) => {
          const ref = modelRef(item) || (item.connection && item.model ? item.connection + ':' + item.model : '');
          const base = catalog.get(ref) || (item.connection && item.model ? catalog.get(item.connection + ':' + item.model) : undefined);
          const effectiveTuning = base
            ? tuningFor(base.provider, { ...tuningOf(base,t), ...(item.tuning || {}) }, base.capacity)
            : tuningFor('compatible', item.tuning as Tuning);
          if (mode === 'chat') {
            if (!base) {
              alert('Reconnect this model to apply its settings.');
              return false;
            }
            pickChatModel(base.id);
            if (item.tuning && !base.custom) saveTuning(effectiveTuning, base,t);
            return true;
          }
          if (item.connection && item.model && name) {
            const res = await act('saveCustomModel', {
              name,
              connection: item.connection,
              model: item.model,
              tuning: effectiveTuning,
            });
            if (res?.customModel) {
              pickChatModel('custom:' + res.customModel.id);
              return true;
            }
          }
          return false;
        }}
        useModel={(ref, adjust) => {
          if (!choices.some((c) => c.id === ref)) {
            if (adjust) alert('Reconnect this model to change its settings.');
            return;
          }
          if (adjust) open('testTune:' + ref, secondary ? 'second' : 'first');
          else pickChatModel(ref);
        }}
        chats={chats}
        openStudioDraft={(job) => {
          setRequestedDraft({ ...job, updatedAt: job.createdAt });
          open('media');
        }}
        media={data!.media || []}
        job={paneJob}
        swapStrip={swapStrip}
        chatTheme={!secondary && resolved.hasChatOverride ? {
          active: showChatLook, toggle: () => chatTheme.show(!showChatLook),
        } : undefined}
        resetThinking={choice && branchThinking.value(t,choice.id)?()=>void writeThinking(t,choice,null):undefined}
        thinking={tune.thinking}
        thinkingLevels={choice?.thinkingSupport?.levels}
        reasoningEffort={tune.reasoning_effort}
        changeThinking={(thinking, effort) =>
          saveTuning({
            ...tune,
            thinking: effort ? (tune.thinking === 'off' ? 'auto' : tune.thinking) : thinking,
            reasoning_effort: effort ?? (thinking === 'off' ? '' : tune.reasoning_effort),
            ...(effort ? { reasoning_budget: '' } : {}),
          },choice,t)
        }
        model={modelName}
        profile={paneProfile}
        supported={choice?.supported}
        choices={choices}
        canSwitch={choices.length > 0}
        look={{...look, size: textSize.value}}
        iosInputs={prefs.iosInputs}
        act={secondary ? secondAct : act}
        mobile={mobile}
        openSummarySeq={!secondary ? summaryRequestSeq : undefined}
        sheet={sceneOwner && !secondary ? 'compact' : sheet}
        peekTask={mobile && sheet === 'peek' && !secondary && !sceneOwner && active && active.id !== 'pi' &&
          !busy && piTask && <PiTaskStrip key={piTask.jobId} task={piTask} open={() => open('pi')} report={errorOf} />}
        setSheet={setSheet}
        compact={!secondary && (!!sceneOwner || (mobile ? sheet === 'compact' : chatMode === 'compact'))}
        hideChat={
          secondary
            ? undefined
            : () => {
                if (mobile) {
                  setSheetHeight(null);
                  setSheet('peek');
                } else {
                  setChatMode('hidden');
                }
              }
        }
        sheetHeight={sheetHeight}
        setSheetHeight={setSheetHeight}
        tabs={paneTabs}
        choose={selectTab}
        closeTab={closeTab}
        split={!!other}
        secondary={secondary}
        toggleSplit={toggleSplit}
        open={(value) => open(value, secondary ? 'second' : 'first')}
        closePopup={() => popup('')}
        drafts={drafts.source}
        attach={changes => drafts.update(destination, changes)}
        setDraft={(text) => drafts.update(destination, { text })}
        send={async (mode, turn, text, ref, _keepComparison, speakerId) => {
          if (!modelName && !ref) {
            open(choices.length ? 'switch' : 'models', secondary ? 'second' : 'first');
            return false;
          }
          let specific;
          try {
            specific = ref ? candidateProfile(ref,t) : paneProfile;
          } catch (e) {
            errorOf(e);
            return false;
          }
          const input = {
            mode, turn, text, instruction: mode === 'send' ? undefined : text, profile: specific, speakerId,
            ...(mode === 'regen' && { repeats: regens, preserveLeaf: true }),
          };
          if (!['send', 'speak', 'regen'].includes(mode))
            return !!(await act('generate', { chat: key, ...selection(t), ...input }));
          try {
            await requestReply(t, 'generate', input, mode === 'send', mode !== 'regen');
            return true;
          } catch (e) {
            errorOf(e);
            return false;
          }
        }}
      />
    );
  }
  const query = appQuery.trim().toLowerCase();
  const shortcuts = ids.filter(k => !hidden.includes(k)).sort((a,b)=>
    launcherGroup(a)-launcherGroup(b) || everyday.indexOf(a)-everyday.indexOf(b));
  const matches = shortcuts.filter(k => appTitle(k).toLowerCase().includes(query));
  const installedFolders = new Set(room.vaultApps?.map(app => app.webApp?.id));
  const available = folderApps.filter(folder => !installedFolders.has(folder.id));
  const folderMatches = available.filter(folder =>
    [folder.name, folder.id].some(name => name?.toLowerCase().includes(query)));
  async function installFolderApp(folder: FolderApp) {
    if (folder.error) return alert(folder.id + ' · ' + folder.error);
    if (installing) return;
    const visit = roomVisitEpochRef.current;
    setInstalling({ id: folder.id, visit });
    try {
      const { app } = await api<{ app: { id: string } }>('webAppInstall', { room: rid, id: folder.id });
      await refreshLatest();
      setInstalling({ id: folder.id, visit, appId: app.id });
    } catch (error) {
      setInstalling(undefined);
      if (visit === roomVisitEpochRef.current) errorOf(error);
    }
  }
  function visitApp(key:AppId,focus=false) {
    if (!visibleApps.current.includes(key) &&
        (['notes','files','media','lorebooks','canvas'].includes(key) || vault.has(key)))
      initiative.opened(key);
    if (focus) focusWindow(key);
    else open(key);
  }
  const grid = (launcher: boolean) => {
    const folders=launcher ? folderMatches : available;
    const entries=launcher ? matches : shortcuts;
    const tile=(k:AppId)=>(
      <div key={k}>
        <button className="shortcut" onClick={() => visitApp(k)} title={appTitle(k)}>
          <Badge id={k} mark={vault.get(k)?.linkIcon} title={appTitle(k)} large />
          <span>{appTitle(k)}</span>
        </button>
        {launcher && !mobile && (
          <Btn
            label={(pins.includes(k) ? 'Unpin ' : 'Pin ') + appTitle(k)}
            icon={pins.includes(k) ? 'PinOff' : 'Pin'}
            cls="pin"
            size={12}
            run={() => pin(pins.includes(k) ? pins.filter((p) => p !== k) : [...pins, k])}
          />
        )}
      </div>
    );
    const installs = !!folders.length && <section aria-label="Web apps from folders">
          <h3>Available to install</h3>
          {folders.map(folder => {
            const name = folder.name || folder.id;
            const pending = installing?.id === folder.id;
            const action = folder.error ? 'Check folder' : pending ? 'Installing…' : 'Install';
            return (
              <div key={'folder-' + folder.id}>
                <button className="shortcut" disabled={!!installing} aria-busy={pending}
                  title={folder.error || folder.description} onClick={() => void installFolderApp(folder)}>
                  <Badge id={`vault-${folder.id}`} title={name} large />
                  <span><strong>{action}</strong><br />{name}</span>
                </button>
              </div>
            );
          })}
        </section>;
    const groups = categories.map((_,index) => entries.filter(k => launcherGroup(k) === index));
    if (mobile && !query) {
      return (
        <div className="phoneCategories">
          <Pages labels={categories}>
            {groups.map((group, index) => (
              <div className="appgrid" key={categories[index]}>
                {group.map(tile)}
                {index === 1 && installs}
                {!group.length && !(index === 1 && installs) && (
                  <p className="emptyCategory">{index === 1
                    ? 'Apps you install or save from Canvas appear here.'
                    : 'No visible apps in this category.'}</p>
                )}
              </div>
            ))}
          </Pages>
        </div>
      );
    }
    return (
      <div className="appgrid">
        {launcher && query ? entries.map(tile) : groups.map((group, index) =>
          group.length > 0 && <section key={categories[index]} aria-label={categories[index]}>
            <h3>{categories[index]}</h3>{group.map(tile)}
          </section>)}
        {installs}
      </div>
    );
  };
  const generating = data.jobs.some((j) => j.status === 'running') ||
      (data.comfy?.jobs || []).some((j) => j.status === 'running');
  const busy = generating || !!initiative.pending;
  const stop = !generating && initiative.pending ? (
    <Btn label="Cancel check-in" icon="X" size={15} hint={initiative.pending} run={initiative.cancel}>
      {mobile?'Cancel':'Cancel check-in'}
    </Btn>
  ) : (
    <Btn label="Hard Stop" icon="Square" size={15} active={busy} cls="stop" run={() => act('stop')}>Stop all</Btn>
  );
  const roomFont = chatFontFamily(look.font, data.fonts || []);
  const frameView = view as 'desktop' | 'mobile';
  const savedFrame = look.frames?.[frameView];
  const wallX = savedFrame?.x ?? look.x;
  const wallY = savedFrame?.y ?? look.y;
  const wallZoom = savedFrame?.zoom ?? look.zoom;
  const wallFit: 'cover' | 'contain' =
    (savedFrame?.fit || look.fit || (fromBloom && !custom ? original.fit : 'cover')) as 'cover' | 'contain';
  const wallLook = resolved.scopeLook(wallScope) as Look;
  const wallEntry = resolved.scopeWallpaper(wallScope);
  const wallSavedFrame = wallLook.frames?.[frameView];
  const wallScopeX = wallSavedFrame?.x ?? wallLook.x;
  const wallScopeY = wallSavedFrame?.y ?? wallLook.y;
  const wallScopeZoom = wallSavedFrame?.zoom ?? wallLook.zoom;
  const wallScopeFit: 'cover' | 'contain' =
    (wallSavedFrame?.fit || wallLook.fit || (fromBloom && !wallEntry ? original.fit : 'cover')) as 'cover' | 'contain';
  const updateWallFrame = (patch: Partial<{ x: number; y: number; zoom: number; fit: '' | 'cover' | 'contain' }>) => {
    saveScopedAppearance(wallScope, {
      look: {
        frames: {
          [frameView]: {
            x: wallScopeX,
            y: wallScopeY,
            zoom: wallScopeZoom,
            fit: wallSavedFrame?.fit ?? wallLook.fit ?? '',
            ...patch,
          },
        },
      },
    });
  };
  const surface = (id: string, prefix = '') =>
    surfaceVars(theme, id, prefix, glass.vars['--glass-tone']) as CSSProperties | undefined;
  const barStyle = surface('taskbar');
  const vars = {
    ...glass.vars,
    ...surface('composer', 'composer-'),
    ...surface('dialogue', 'dialogue-'),
    '--terminal-ink': theme.surface || '#06120d',
    '--terminal-active': look.autoTint ? '#79ff9d' : glass.vars['--control-accent'],
    '--paper-sheet': paperColor(theme.surface || '#fbf6e9'),
    '--paper-ink':'#2d211a',
    '--paper-accent':look.autoTint ? '#844024' : paperColor(look.accent,true),
    '--room-font':roomFont || undefined,
    '--interface-font':roomFont || prefs.font + ', system-ui,sans-serif',
    ...surface('popup', 'popup-'),
    fontFamily: roomFont || prefs.font + ', system-ui,sans-serif',
    ...(fromBloom && {
      '--bg': glass.neutralize(original.palette.bg, 72),
      '--bg2': glass.neutralize(original.palette.bg2, 60),
      '--surface': glass.neutralize(original.palette.surface, 78),
      '--accent':
        'color-mix(in srgb, ' +
        glass.accent +
        ' ' +
        Math.round(100 - 38 * glass.balance) +
        '%, #fff1ed)',
      '--veil': glass.balance,
      '--text': original.palette.text,
      '--muted': original.palette.textMuted,
      '--middle': look[mobile ? 'mobile' : 'opacity'] === 100 ? 1 : 0.92,
      '--top': look[mobile ? 'mobile' : 'opacity'] === 100 ? 1 : 0.78,
    }),
    '--menu-bg': theme.surface || 'var(--paper)',
    '--pop-bg': theme.popup || 'var(--paper)',
    '--menu-alpha': theme.menuOpacity + '%',
    '--pop-alpha': theme.popOpacity + '%',
    '--menu-blur': theme.menuBlur + 'px',
    '--pop-blur': theme.popBlur + 'px',
    '--fit': wallFit,
    '--position': wallX + '% ' + wallY + '%',
    '--zoom': live ? 1 : wallZoom / 100,
    '--blur': look.blur + 'px',
    '--frost': look.frost + 'px',
    '--size': textSize.value + 'px',
    '--compact-text': textSize.value < 14 ? 'var(--size)' : undefined,
    '--ui': String(prefs.uiScale / 100),
    '--width': width + 'px',
    '--b-reading-font': roomFont || 'Lora, Georgia, serif',
    '--b-offset': offsetX + 'px',
    '--stage':
      mobile && sheet === 'half'
        ? 'calc(100% - max(min(170px, 50%), ' + (sheetHeight || '50%') + '))'
        : mobile
          ? 'calc(100% - 44px)'
          : '100%',
    '--scene-strength': String(Math.max(0, Math.min(100, look.sceneStrength ?? 55)) / 100),
  } as CSSProperties;
  return (
    <SceneDialogue.Provider value={sceneDialogue}>
    <SystemReadings enabled={needSystemInfo}>
    <main
      style={vars}
      className={'bloomB ' + (mobile ? 'phone' : 'desktop')}
      data-chat-front={front || undefined}
      data-app-menu={mobile && active && appMenus[active.id] || undefined}
      data-desktop-app={desktopApp}
      data-scene-dialogue={!!sceneOwner || undefined}
      data-dock={offsetX ? 'left' : floating ? 'float' : 'right'}
      data-split={!!other||undefined}
      data-compact-chat={!mobile&&chatMode==='compact'||undefined}
      data-glass={fromBloom ? 'openbloom' : look.adaptive ? 'room' : 'classic'}
      data-material={theme.material || 'glass'}
      data-popup-style={surfaceMaterial(theme,'popup')}
      data-composer-style={surfaceMaterial(theme,'composer')}
      data-dialogue-style={surfaceMaterial(theme,'dialogue')}
      data-own-composer={!!theme.surfaces?.composer||undefined}
      data-own-popup={!!theme.surfaces?.popup||undefined}
      data-dialogue-custom={theme.surfaces?.dialogue ? 'true' : undefined}
      data-composer={theme.surfaces?.composer || theme.material!=='glass' ? 'custom' : undefined}
      data-recording={recording || undefined}
      data-sheet={mobile ? sheet : undefined}
      onPointerDownCapture={(e) => {
        noteWindowUse((e.target as Element).closest<HTMLElement>('.window')?.dataset.surface);
        if (mobile) return;
        const target = e.target as Element;
        if (desktopApp && target.closest('.standaloneHtml[data-desktop]')) return;
        const pane = target.closest('.window, .chat');
        if (pane) {
          desktopAppFocused.current = pane.classList.contains('window');
          setFront(!desktopAppFocused.current);
        }
      }}
      onFocusCapture={(e) => {
        if (!mobile && e.target.closest('.chat')) { desktopAppFocused.current = false; setFront(true); }
      }}
      data-live={live || undefined}
      data-no-blur={look.blur <= 0 ? 'true' : undefined}
      data-panel-blurred={look.blur >= 4 ? 'true' : undefined}
      data-no-frost={look.frost <= 0 ? 'true' : undefined}
      data-reduced={prefs.reduced || undefined}
      data-ios-inputs={prefs.iosInputs || undefined}
    >
      {customStyle && <style data-room-css>{customStyle}</style>}
      {!!data.fonts?.length && <style>{customFontCss(data.fonts)}</style>}
      {live ? (
        <iframe
          className="wall"
          ref={blossom.frame}
          key={resolved.wallpaper.url}
          title="Room wallpaper"
          tabIndex={-1}
          aria-hidden="true"
          inert
          sandbox="allow-scripts"
          src={resolved.wallpaper.url}
        />
      ) : (
        <div className="wall" />
      )}
      {look.scene && (
        <div className="atmosphere" data-scene={look.scene} aria-hidden="true" />
      )}
      <div className="appDeck" style={{ '--chat-layer': wins.length + 2 } as CSSProperties}>
      {data.reactions?.some(r=>r.room===rid && r.enabled) && <RoomStage key={rid}
        clips={data.reactions.filter(r=>r.room===rid)} thread={thread} reduced={prefs.reduced}
        writing={data.jobs.some(j=>j.chat===thread.chat.id && j.status==='running')}/>}
      {resolved.decoration && !prefs.reduced && (
        <DecorationFrame
          key={resolved.decoration.url}
          room={rid}
          chatId={id || ''}
          decoration={resolved.decoration as { source: 'chat' | 'room'; url: string; revision: string; bindings?: string[] }}
          values={thread?.displayValues?.values || {}}
          revision={thread?.displayValues?.revision || 0}
          onVisualCheck={(snap) => {
            if (!id) return;
            void api('displayVisualCheck', { chat: id, leaf: thread?.chat?.leaf || '', ...snap }).catch(() => {});
          }}
        />
      )}
      {!mobile && !desktopApp && look.icons && (
        <div className="homegrid" aria-label="Home apps">{grid(false)}</div>
      )}
      {(mobile || chatOpen || sceneOwner) && (
        <div className="panes">
          {!mobile && other && otherThread && pane(otherThread, true)}
          {pane(thread)}
        </div>
      )}
      <div className="windows">
        {[...wins]
          .sort((a, b) => a.id.localeCompare(b.id))
          .map((w) => (
          <Window
            key={w.id}
            title={appTitle(w.id)}
            mark={vault.get(w.id)?.linkIcon}
            themeColor={vault.get(w.id)?.themeColor}
            ownStyle={!!(theme.surfaces?.windows || theme.surfaces?.[isCanvasWindowId(w.id)?'canvas':w.id])}
            finish={surfaceMaterial(theme,isCanvasWindowId(w.id) ? 'canvas' : w.id)}
            surface={surface(isCanvasWindowId(w.id) ? 'canvas' : w.id)}
            win={w.id === desktopApp ? {
              ...w, hidden: mobile && !!active, maximized: false,
              rect: { x: 0, y: 0, w: wide, h: innerHeight },
            } : mobile && w !== active ? { ...w, hidden: true } : w}
            wide={wide}
            offsetX={offsetX}
            mobile={mobile}
            zIndex={w.id === desktopApp ? 0 : wins.indexOf(w) + (desktopApp ? 2 : 1)}
            focus={() => {
              if (w.id === desktopApp) return;
              if (w !== wins.at(-1)) windows((prev) => [...prev.filter((v) => v.id !== w.id), w]);
            }}
            close={() => {
              setAppMenus((prev) => {
                if (!prev[w.id]) return prev;
                const next = { ...prev };
                delete next[w.id];
                return next;
              });
              close(w.id);
            }}
            patch={(v) => patch(w.id, v)}
            headerLeft={
              vault.has(w.id) || isCanvasWindowId(w.id) ? (
                <Btn
                  label={isCanvasWindowId(w.id) ? 'Canvas menu' : 'App menu'}
                  icon="Menu"
                  active={!!appMenus[w.id]}
                  cls={'appMenuBtn' + (appAlerts[w.id] ? ' hasAlert' : '')}
                  run={() => setAppMenus((prev) => ({ ...prev, [w.id]: !prev[w.id] }))}
                />
              ) : undefined
            }
            headerExtra={
              w.id === 'media' ? <span className="mediaProvider" ref={setMediaHeader} /> :
              w.id === 'ovis' && ovisQuota ? (
                <span className="ovisHeaderQuota" title={ovisQuota}>{ovisQuota}</span>
              ) : undefined
            }
          >
            {app(w.id)}
            {w.fullscreen && !w.hidden && (!mobile || active===w) && (w.id==='canvas' || isCanvasWindowId(w.id)) &&
              <CanvasFullscreenControls close={()=>patch(w.id,{fullscreen:false})}/>}
          </Window>
        ))}
      </div>
      </div>
      {mobile ? (
        <nav className="mobile" style={barStyle} data-own-style={!!theme.surfaces?.taskbar||undefined} data-finish={surfaceMaterial(theme,'taskbar')}>
          <Btn label="Recents" icon="LayoutGrid" hint="All apps and recent windows" active={pop === 'apps'} run={() => open('apps')}>Recents</Btn>
          <Btn
            label="Home"
            active={!active && sheet==='peek' && !pop}
            icon="House"
            run={() => {
              mobileReturnToChat.current = null;
              windows(wins.map((w) => ({ ...w, hidden: true })));
              setSheetHeight(null);
              setSheet('peek');
              popup('');
            }}
          >Home</Btn>
          <Btn
            label="Chat"
            icon="MessageCircle"
            active={visible}
            run={() => {
              mobileReturnToChat.current = null;
              setSheetHeight(null);
              setSheet(sheet === 'peek' ? lastSheetRef.current : 'peek');
            }}
          >Chat</Btn>
          <Btn label="Ask assistant (Alt+K)" icon="Sparkles" cls="popupAssistantTrigger" active={askOpen} run={()=>setAskOpen(v=>!v)}>Ask</Btn>
          {busy ? stop : active && (sheet==='peek' || sheet==='half')
            ? <Btn label="Close app" icon="SquareX" run={()=>close(active.id)}>Close</Btn>
            : desktopApp && !active && (sheet==='peek' || sheet==='compact')
              ? <Btn label="Return to window" hint={appTitle(desktopApp)} icon="AppWindow" run={()=>open(desktopApp)}>Restore</Btn>
            : sheet==='peek'
              ? <Btn label="Wallpaper" icon="Image" run={()=>open('wallpaper')}>Wallpaper</Btn>
              : <Btn label="Settings" icon="Settings" run={()=>open('settings')}>Settings</Btn>}
        </nav>
      ) : (
        <nav className="taskbar" style={barStyle} data-own-style={!!theme.surfaces?.taskbar||undefined} data-finish={surfaceMaterial(theme,'taskbar')}>
          <Btn label="Apps" icon="LayoutGrid" active={pop === 'apps'} run={() => open('apps')}>
            Apps
          </Btn>
          <Btn label="Toggle chat" icon="MessageCircle" active={chatOpen} run={()=>{
            if(!chatOpen || (!front && wins.some(w=>!w.hidden) && (floating || chatMode==='compact' || wide===innerWidth))) {
              setFront(true);setChatOpen(true);
            } else setChatOpen(false)
          }}>Chat</Btn>
          <hr />
          <div className="pins">
            {Array.from(
              new Set([
                ...(desktopApp ? [desktopApp] : []),
                ...pins.filter((k) => installed(k) && !hidden.includes(k)),
                ...wins.map((w) => w.id),
              ]),
            ).map((key) => {
              const win = wins.find((w) => w.id === key);
              const label = key === desktopApp ? 'Return ' + appTitle(key) + ' to window' : appTitle(key);
              return (
                <button
                  key={key}
                  title={label}
                  aria-label={label}
                  className={key===desktopApp ? 'desktopReturn' : win ? 'running' : ''}
                  data-focused={win&&!win.hidden && win===wins.filter(w=>!w.hidden).at(-1) && !front || undefined}
                  aria-pressed={key === desktopApp || (!!win && !win.hidden)}
                  draggable={pins.includes(key)}
                  onDragStart={(e) => e.dataTransfer.setData('text/plain', key)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    const k = e.dataTransfer.getData('text/plain') as AppId;
                    if (!pins.includes(k) || k === key) return;
                    const arr = pins.filter((a) => a !== k);
                    arr.splice(pins.indexOf(key), 0, k);
                    pin(arr);
                  }}
                  onClick={() =>
                    win
                      ? !win.hidden && win === wins.filter((w) => !w.hidden).at(-1)
                        && !(front && chatOpen && (floating || chatMode==='compact' || wide===innerWidth))
                        ? patch(key, { hidden: true })
                        : visitApp(key,true)
                      : visitApp(key)
                  }
                >
                  {key === desktopApp
                    ? <Icon name="AppWindow" />
                    : <Badge id={key} mark={vault.get(key)?.linkIcon} title={appTitle(key)} />}
                  <span className="bAppTitle">{key === desktopApp ? 'Restore '+appTitle(key) : appTitle(key)}</span>
                </button>
              );
            })}
          </div>
          <i />
          <Btn
            label={hasLlamaSwap ? 'llama-swap' : 'System monitor'}
            icon="Cpu"
            run={() => open(hasLlamaSwap ? 'llamaswap' : 'system')}
          >
            <GpuLabel fallback={generating ? 'Generating' : hasLlamaSwap ? 'llama-swap' : 'System'} />
          </Btn>
          <Btn label="Side by side" icon="Columns2" active={!!other} run={toggleSplit}/>
          <Btn label="Tile windows" icon="Grid2X2" run={() => open('tile')}/>
          <Btn label="Ask assistant (Alt+K)" icon="Sparkles" cls="popupAssistantTrigger" active={askOpen}
            run={()=>setAskOpen(v=>!v)}>Ask</Btn>
          {busy&&stop}
          {!wins.some(w=>w.id==='settings') && !pins.includes('settings') &&
            <Btn label="Settings" icon="Settings" run={()=>open('settings')}/>}
          <hr/>
          <TaskbarClock />
        </nav>
      )}
      {pop === 'apps' && (
        <Pop title={mobile ? 'Recents' : 'Apps'} close={() => popup('')} position="launcher" className="bLauncher">
          <label className="bFind"><Icon name="Search"/>
            <input autoFocus={!mobile} type="search" placeholder="Find an app" aria-label="Find an app" value={appQuery}
              onKeyDown={event=>{
                if(event.key!=='Enter'||event.nativeEvent.isComposing)return;
                if (matches.length) visitApp(matches[0]);
                else if (query && folderMatches.length) void installFolderApp(folderMatches[0]);
              }} onChange={e=>setAppQuery(e.target.value)}/>
            {!mobile && !appQuery && <kbd>Ctrl K</kbd>}
          </label>
          {mobile && grid(true)}
          {!query && (
            <div className="row appQuick">
              <Btn icon="Image" label="Wallpaper" run={() => open('wallpaper')}>
                Wallpaper
              </Btn>
              <Btn
                icon="Camera"
                label="Screenshot to Files"
                disabled={shooting}
                run={() => void takeScreenshot()}
              >
                Screenshot
              </Btn>
              <Btn
                icon="Sparkles"
                label="Ask assistant"
                run={() => {
                  popup('');
                  setAskOpen(true);
                }}
              >
                Ask
              </Btn>
            </div>
          )}
          {!mobile && grid(true)}
          {query && !matches.length && !folderMatches.length &&
            <p role="status">No matching apps.</p>}
          {!query&&<div className="recents">
            {recording && <button className="line" onClick={()=>{
              stopRecording();
              open('diagnostics');
            }}>Finish recording</button>}
            {wins.length>0 && <small>Recent apps</small>}
            {!wins.length && <small>No open apps</small>}
            {wins
              .slice()
              .reverse()
              .map((w) => (
                <div className="row" key={w.id}>
                  <button className="line" onClick={() => { popup(''); visitApp(w.id,true); }}>
                    <Badge id={w.id} mark={vault.get(w.id)?.linkIcon} title={appTitle(w.id)} />
                    {appTitle(w.id)}{w.id === desktopApp && ' · Return to window'}
                  </button>
                  <Btn icon="X" label={'Quit ' + appTitle(w.id)} run={() => close(w.id)} />
                </div>
              ))}
          </div>}
        </Pop>
      )}
      {pop === 'tile' && (
        <Pop title="Window layout" close={() => popup('')} position="tray">
          <div className="row">
            {([1, 2, 3] as const).map((n) => (
              <button key={n} disabled={!wins.some((w) => !w.hidden)} onClick={() => tile(n)}>
                {n} {n === 1 ? 'column' : 'columns'}
              </button>
            ))}
            <button disabled={!wins.some((w) => !w.hidden)} onClick={() => tile('grid4')}>
              2×2 grid
            </button>
            <button
              disabled={wins.length < 2}
              onClick={() => {
                windows((prev) => cycleWindowFocus(prev, 1));
                popup('');
              }}
            >
              Next window
            </button>
          </div>
        </Pop>
      )}
      {pop === 'lineup' && (
        <Pop owner={owner} title="Compare models" close={()=>popup('')} focusOnOpen>
          <ModelLineup key={compareChat} choices={choices} selected={checked}
            done={ids=>{selectModels(ids);popup('');}} manage={()=>open('models')}/>
        </Pop>
      )}
      {pop === 'switch' && (
        <Pop owner={owner} position="modelSwitcher" title="Switch model" close={() => popup('')}>
          {model && !choice && (
            <p role="status">
              {selectedApi
                ? 'The selected model is unavailable on ' + selectedApi.name + '.'
                : 'The selected API is unavailable.'}{' '}
              Your draft stays here until you press Send.
            </p>
          )}
          <ModelList
            stars={modelStars}
            connections={data.connections}
            customModels={data.customModels || []}
            model={model}
            swapStates={swapStates}
            onSwapLoad={loadSwapModel}
            onSwapUnload={unloadSwapModel}
            pick={(key) => {
              selectModels([key]);
              popup('');
            }}
          />
          <div className="modelSwitcherFoot">
            <LinkRow icon="Columns2" label="Compare models" run={()=>popup('lineup')}/>
            {compareThread.comparison && (
              <LinkRow
                icon="Columns2"
                label="Comparison history"
                run={() => popup('compareReview')}
              />
            )}
            {hasLlamaSwap && (
              <Switch
                label="Follow loaded model"
                checked={
                  followLoaded && !choice?.custom && (!model || choice?.router === 'llama-swap')
                }
                change={(enabled) => {
                  setFollowLoaded(enabled);
                  if (enabled) {
                    const ready = choices.find(
                      (c) => !c.custom && swapStates[c.id]?.state === 'ready',
                    );
                    setModel(
                      ready?.id ||
                        choices.find((c) => !c.custom && c.router === 'llama-swap')?.id ||
                        '',
                    );
                  }
                }}
              />
            )}
            <LinkRow icon="Settings" label="Manage models & APIs" run={() => open('models')} />
          </div>
        </Pop>
      )}
      {(pop === 'compareReview' || compareTarget) && (
        <Compare
          key={compareChat + pop + (compareSeed?.choiceId || '')}
          owner={owner}
          thread={compareThread}
          choices={choices}
          currentModel={model}
          tuningOf={item=>tuningOf(item,compareThread)}
          ready={swapStates}
          stars={modelStars.ids}
          running={data.jobs.some((j) => j.chat === compareChat && j.status === 'running')}
          target={compareTarget}
          start={(entries, target, stage) => runModels(compareThread, entries, target, 1, !!stage)}
          review={pop === 'compareReview'}
          revisit={async (turn) => {
            if (await (compareThread === otherThread ? secondAct : act)('select', { chat: compareChat, turn })) popup('');
          }}
          close={() => {
            setCompareSeed(undefined);
            popup('');
          }}
        />
      )}
      {pop === 'wallpaper' && (
        <Pop title={room.card.name + ' · Wallpaper'} close={() => popup('')}>
          <Wallpaper
            room={rid}
            chatId={id}
            scope={wallScope}
            scopeInfo={makeScopeInfo(wallScope, setWallScope)}
            historyProps={layoutHistory}
            activeSource={resolved.wallpaper.source}
            blossom={blossom.controls}
            decoration={resolved.decoration as { source: 'chat' | 'room'; url: string; revision: string } | null}
            clearDecoration={
              resolved.decoration
                ? () =>
                    void act('desktopDecoration', {
                      scope: resolved.decoration!.source,
                      room: rid,
                      ...(resolved.decoration!.source === 'chat' ? { chat: id } : {}),
                      html: '',
                    })
                : undefined
            }
            view={frameView}
            custom={!!wallEntry}
            live={!!wallEntry?.live}
            frame={{ x: wallScopeX, y: wallScopeY, zoom: wallScopeZoom, fit: wallScopeFit }}
            updateFrame={updateWallFrame}
            act={act}
            reset={(restore) => {
              if (wallScope === 'chat') {
                const chatEntry = serverEntryFor('chat', rid, id)?.data?.look;
                const hasChatFrame = !!chatEntry?.frames?.[frameView];
                if (restore) {
                  if (hasChatFrame) {
                    saveScopedAppearance('chat', { look: { frames: { [frameView]: null } } });
                  }
                } else {
                  saveScopedAppearance('chat', {
                    look: { frames: { [frameView]: { x: 50, y: 50, zoom: 100, fit: 'cover' } } },
                  });
                }
                return;
              }
              const roomLook = serverEntryFor('room', rid, id)?.data?.look;
              if (restore && !roomLook?.frames?.[frameView] && !roomLook?.fit && roomLook?.x === undefined && roomLook?.y === undefined && roomLook?.zoom === undefined) {
                return;
              }
              saveScopedAppearance(wallScope, {
                look: {
                  frames: { [frameView]: null },
                  x: restore ? (original?.look?.x ?? 50) : 50,
                  y: restore ? (original?.look?.y ?? 42) : 50,
                  zoom: restore ? (original?.look?.zoom ?? 100) : 100,
                  fit: '',
                },
              });
            }}
            close={() => popup('')}
          />
        </Pop>
      )}
      {testTune && (
        <Pop owner={owner} title={'Samplers · ' + testTune.name} position="samplerSheet" close={() => popup('')}>
          <Samplers key={testTune.id} sheetMode="quick"
            model={testTune.baseRef} engine={testTune.provider} automatic={testTune.automatic}
            server={testTune.server} capacity={testTune.capacity} supported={testTune.supported}
            thinkingSupport={testTune.thinkingSupport}
            onProbeThinking={async () => {
              await act('probeThinkingLevels', { connection: testTune.connectionId, model: testTune.baseModel });
            }}
            tune={tuningOf(testTune,compareThread)} save={(next) => saveTuning(next,testTune,compareThread)} />
        </Pop>
      )}
      {(pop === 'appearance' || pop === 'quick' || pop === 'limits') && (
        <Pop
          key={pop}
          owner={owner}
          title={pop !== 'appearance' ? 'Samplers' : room.card.name + ' · Appearance'}
          position={pop !== 'appearance' ? 'samplerSheet' : 'top'}
          close={() => popup('')}
        >
          {pop !== 'appearance' ? (
            choice ? (
              <Samplers
                key={JSON.stringify([model,compareThread.chat.id,compareThread.chat.leaf])}
                model={choice.baseRef}
                engine={engine}
                automatic={choice.automatic}
                server={choice.server}
                capacity={choice.capacity}
                supported={choice.supported}
                thinkingSupport={choice.thinkingSupport}
                onProbeThinking={async () => {
                  await act('probeThinkingLevels', { connection: choice.connectionId, model: choice.baseModel });
                }}
                sheetMode={pop}
                preview={{
                  room,
                  thread: compareThread,
                  installedApps: data.installedApps || [],
                  drafts: drafts.source,
                  requestProfile:profileFor(compareThread),
                }}
                tune={tuningOf(choice,compareThread)}
                save={next=>saveTuning(next,choice,compareThread)}
              />
            ) : (
              <button onClick={() => open('models')}>Choose a model to adjust its settings</button>
            )
          ) : (
            app('appearance', pop)
          )}
        </Pop>
      )}
      {toast && (
        <button
          className="toast"
          aria-live="polite"
          onClick={() => {
            if (toast.app) {
              open(toast.app);
            } else {
              const c = toast.id ? data.chats.find((c) => c.id === toast.id) : undefined;
              if (c) {
                if (c.room!==rid) enter(c.room);
                void openChatIntent(c.id, c.room);
              }
            }
            notify(undefined);
          }}
        >
          {toast.text}
        </button>
      )}
      <input
        ref={shotInput}
        type="file"
        accept="image/*"
        hidden
        aria-label="Upload screenshot to Files"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void uploadPickedScreenshot(file);
        }}
      />
      {(error || !online) && (
        <div role="alert" className="toast">
          {error || 'Reconnecting…'}
          {error && <Btn label="Dismiss error" icon="X" run={() => alert('')} />}
        </div>
      )}
      <PopupAssistant
        key={chat?.id}
        activeApp={wins.filter(w => !w.hidden).at(-1)?.id || (visible ? 'chat' : 'home')}
        chat={chat}
        model={choice && selectedApi ? { connection: choice.connectionId, model: choice.baseModel,
          url: selectedApi.url, server: choice.server, provider: choice.provider } : undefined}
        jobs={data.activeJobs}
        config={data.assistantConfig}
        onConfigSaved={assistantConfig => setData(prev => prev && { ...prev, assistantConfig })}
        open={askOpen}
        onOpenChange={setAskOpen}
        onJumpToApp={(targetApp, section) => {
          if (section === 'summary' || (targetApp === 'chat' && section === 'summary')) {
            popup('');
            if (mobile) setSheet('full');
            else setChatOpen(true);
            setSummaryRequestSeq((n) => n + 1);
            return;
          }
          if (targetApp === 'models' || section === 'connections') {
            open('models');
            return;
          }
          if (targetApp === 'limits' || section === 'context') {
            open('limits');
            return;
          }
          open(targetApp);
        }}
      />
    </main>
    </SystemReadings>
    </SceneDialogue.Provider>
  );
}
createRoot(document.getElementById('root')!).render(needsLogin ? <OwnerLogin /> : <Bloom />);
