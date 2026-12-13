import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  createFile as apiCreateFile,
  createFolder as apiCreateFolder,
  writeFile as apiWriteFile,
  quitApp,
} from "./lib/api";
import type { EditorHandle } from "./components/editor/Editor";
import Welcome from "./components/shell/Welcome";
import ModulePicker from "./components/shell/ModulePicker";
import AppModals from "./components/shell/AppModals";
import MainShell from "./components/shell/MainShell";
import {
  loadLayout,
  saveLayout,
  type PanelId,
  type PanelLayout,
} from "./lib/panels";
import { EMBED_EVENT } from "./components/editor/slashComplete";
import { buildCommands } from "./lib/commands";
import { barViews, unhideSwitchedOn } from "./lib/sidebar";
import BarCustomize from "./components/shell/BarCustomize";
import { enableFeature, featureOn, gateCommands, newlyOn, shownView } from "./lib/modules";
import type { ToolDeps } from "./lib/aiTools";
import {
  useSettings,
  useToast,
  useDialog,
} from "./state";
import { useVaultTree } from "./hooks/useVaultTree";
import { useCryptoSession } from "./hooks/useCryptoSession";
import { useAiUnload } from "./hooks/useAiUnload";
import { useGitAutomation } from "./hooks/useGitAutomation";
import { useTabs } from "./hooks/useTabs";
import { useGraph } from "./hooks/useGraph";
import { useBacklinks } from "./hooks/useBacklinks";
import { useUnlinked } from "./hooks/useUnlinked";
import { useStarred } from "./hooks/useStarred";
import { useRecent } from "./hooks/useRecent";
import { useCanvas } from "./hooks/useCanvas";
import { useWorkspaces } from "./hooks/useWorkspaces";
import { useOutline } from "./hooks/useOutline";
import { useFileOps } from "./hooks/useFileOps";
import { useMenuActions } from "./hooks/useMenuActions";
import { useVaultTabs } from "./hooks/useVaultTabs";
import { useVaultSession } from "./hooks/useVaultSession";
import { useNoteIndex } from "./hooks/useNoteIndex";
import { useSearch } from "./hooks/useSearch";
import { useGlobalHotkeys } from "./hooks/useGlobalHotkeys";
import { useDiskReconcile } from "./hooks/useDiskReconcile";
import { useFoxChat } from "./hooks/useFoxChat";
import { useFoxShell } from "./hooks/useFoxShell";
import type { AiAction } from "./lib/aiPrompts";
import "./styles.css";

type CenterView = "editor" | "graph" | "canvas" | "base" | "kanban" | "dashboard" | "repos";
type EditorMode = "live" | "source" | "preview" | "split";


export default function App() {
  // ---- Cross-cutting context (settings, notifications, dialogs) ----
  const { settings, setSettings, dark, toggleTheme } = useSettings();
  const [barMenu, setBarMenu] = useState<{ x: number; y: number } | null>(null);
  const { toast, notify, dismiss: dismissToast } = useToast();
  const { askInput, askConfirm, state: dialog, close: closeDialog } = useDialog();

  // ---- Vault selection ----
  const {
    vault, vaults, missingVault, bootstrapped,
    openVault, pickVault, browseVaultLocation, createVaultAt, forget: forgetVaultEntry,
    goHome: onHome, switchVault: onSwitchVault,
  } = useVaultSession({
    autoOpenLastVault: settings.autoOpenLastVault,
    // These come from hooks below that need `vault`; the session calls them later, through a ref.
    saveAll: () => flushAll(),
    askConfirm,
    onLeave: () => saveBeforeLeave(),
    onNeedsUnlock: (needed) => setNeedsUnlock(needed),
  });

  // ---- Workspace layout (sidebars, panels) ----
  const [layout, setLayout] = useState<PanelLayout>(() => loadLayout());
  const panelOpen = (id: PanelId) =>
    layout.activeLeft === id || layout.activeRight === id;
  const applyLayout = useCallback((next: PanelLayout) => {
    setLayout(next);
    saveLayout(next);
  }, []);
  /** Open a panel wherever it lives, bringing its sidebar into view. */
  const openPanel = useCallback(
    (id: PanelId) =>
      setLayout((l) => {
        const next = l.right.includes(id)
          ? { ...l, activeRight: id }
          : { ...l, activeLeft: id };
        saveLayout(next);
        return next;
      }),
    []
  );

  // ---- Center view + editor mode ----
  const [center, setCenter] = useState<CenterView>("editor");
  const [graphMode, setGraphMode] = useState<"global" | "local">("global");
  const [mode, setMode] = useState<EditorMode>(() => settings.defaultMode);
  const editorRef = useRef<EditorHandle>(null);
  // Set by GraphView so the "Adatta" button can re-frame the whole graph.
  const graphFitRef = useRef<(() => void) | null>(null);
  const [showTerminal, setShowTerminal] = useState(false);
  // "⋯" overflow menu in the editor toolbar.
  const [toolbarMenu, setToolbarMenu] = useState(false);
  // Bumped to make the Git panel re-read status after external changes.
  const [gitRefresh, setGitRefresh] = useState(0);
  // Open when the user picks /Embed in the slash menu.
  const [embedDialog, setEmbedDialog] = useState(false);

  // ---- Sidebar drag-resize state ----
  const [sidebarW, setSidebarW] = useState(260);
  const [rightSidebarW, setRightSidebarW] = useState(300);
  const [termH, setTermH] = useState(260);

  // ---- Tags panel ----
  const [tags, setTags] = useState<[string, number][]>([]);


  // ---- Template picker ----
  const [templatePicker, setTemplatePicker] = useState(false);

  // ---- Other top-level modals ----
  const [palette, setPalette] = useState(false);
  const [paletteCmd, setPaletteCmd] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  // ---- Persistent UI state (localStorage-backed hooks) ----
  const { starred, toggle: toggleStar, follow: followStar } = useStarred(vault);
  const { recent, remember: rememberRecent, follow: followRecent } = useRecent();
  const { workspaces, save: saveWorkspaceList, load: loadWorkspaceList } = useWorkspaces(vault);

  // ---- Vault data (tree, mdFiles, encrypted, watcher) ----
  const { tree, mdFiles, encrypted, refreshKey, refresh: refreshTree } = useVaultTree(vault);

  // ---- Crypto session (auto-lock + lock state) ----
  // Set once the tabs exist (below); the lock timers call it before dropping the key.
  const sealOnLock = useRef(async () => {});
  // Encrypted notes closed by the last lock, reopened after unlocking.
  const sealedPaths = useRef<string[]>([]);
  const { needsUnlock, setNeedsUnlock } = useCryptoSession(
    vault,
    settings.autoLockMinutes,
    settings.autoLockOnBlur,
    notify,
    () => sealOnLock.current()
  );

  // ---- Tabs (open notes, autosave, history) ----
  const {
    tabs,
    setTabs,
    activePath,
    setActivePath,
    activeTab,
    pinned,
    setPinned,
    rightTab,
    closeRight,
    openFile: openTab,
    closeTab,
    saveAll,
    followPath,
    updateContent,
    saveTab,
    saveRight,
    updateRight,
    openInRightPane,
    canGoBack,
    canGoForward,
    navBack,
    navForward,
    reset: resetTabs,
    reloadFromDisk,
    forceReload,
    sealTabs,
  } = useTabs(vault, {
    notify,
    encrypted,
    onCorrupted: async (path) => {
      void path;
      return askConfirm(
        "Questa nota è danneggiata e non si apre per intero. Provo a recuperare " +
          "i blocchi ancora leggibili? Il testo avrà dei vuoti segnalati, e non " +
          "verrà salvato finché non lo salvi tu."
      );
    },
    onDraftFound: async () =>
      askConfirm(
        "È stata trovata una bozza non salvata di questa nota (probabile chiusura anomala). Ripristinarla?"
      ),
  });

  // ---- Fox AI chat: one conversation for the whole session ----
  const [foxOpen, setFoxOpen] = useState(false);
  // Filled in below, once the commands exist; read when the fox acts.
  const toolDepsRef = useRef<() => ToolDeps | null>(() => null);
  const fox = useFoxChat({
    settings,
    getNote: useCallback(
      () => (activeTab ? { path: activeTab.path, name: activeTab.name, text: activeTab.content } : null),
      [activeTab]
    ),
    getTarget: useCallback(() => editorRef.current?.getAiTarget() ?? null, []),
    applyAi: useCallback((t, result, mode) => editorRef.current?.applyAi(t, result, mode) ?? null, []),
    notify,
    getToolDeps: useCallback(() => toolDepsRef.current(), []),
  });
  // ---- Local AI: free the model's memory when FoxNote is not in use ----
  useAiUnload(settings, fox.busy);
  const closeFox = useCallback(() => setFoxOpen(false), []);
  const closeSettingsModal = useCallback(() => setShowSettings(false), []);
  const { closeSettings } = useFoxShell({
    recheck: fox.recheck,
    open: foxOpen,
    onCloseChat: closeFox,
    onCloseSettings: closeSettingsModal,
  });
  const openFox = useCallback(() => setFoxOpen(true), []);
  const { runAction: foxRunAction } = fox;
  const runAiAction = useCallback(
    (action: AiAction) => {
      setFoxOpen(true);
      foxRunAction(action);
    },
    [foxRunAction]
  );

  // Reset tabs and history when the vault changes.
  useEffect(() => {
    if (vault) resetTabs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault]);

  // The view actually drawn: the reconcile must see the switch back to the editor.
  const view = shownView(settings.modules, center, settings.featuresOff);
  useDiskReconcile({ vault, activePath, refreshKey, view, reloadFromDisk, forceReload, askConfirm });

  // ---- Git automation (auto-commit, idle commit, pull on startup) ----
  // With the Git module off nothing runs: no timers, no pull on opening.
  const gitVault = featureOn(settings.modules, "git") ? vault : null;
  const { autoCommit: gitAutoCommit } = useGitAutomation(gitVault, settings, tabs, notify, () =>
    setGitRefresh((n) => n + 1)
  );

  // ---- Graph + derived backlink/outline data ----
  const { graph, scope: graphScope, buildGlobal: buildGraph, buildLocal: buildLocalGraph } = useGraph(vault);
  // Backlinks and mentions are only drawn under the preview: computing them in
  // the other modes was work for nothing on every note change.
  const linksPath = mode === "preview" || mode === "split" ? activePath : null;
  const backlinks = useBacklinks(vault, linksPath, activeTab?.name, mdFiles, refreshKey);
  const unlinked = useUnlinked(vault, linksPath, activeTab?.name, refreshKey);
  const outline = useOutline(activeTab?.content);

  // ---- Helpers bound to the current vault ----
  // Wrapped in useCallback so the `commands` memo (and useFileOps) have stable
  // deps and don't capture stale closures (bug fix #18). They read the vault
  // through vaultRef so they don't need vault in their deps.
  const vaultRef = useRef<string | null>(vault);
  vaultRef.current = vault;
  const inVault = useCallback(() => vaultRef.current ?? "", []);
  const readFile = useCallback(
    (path: string) => import("./lib/api").then((m) => m.readFile(inVault(), path)),
    [inVault]
  );
  const writeFile = useCallback(
    (path: string, content: string) => apiWriteFile(inVault(), path, content),
    [inVault]
  );
  const createFile = useCallback(
    (path: string) => apiCreateFile(inVault(), path),
    [inVault]
  );
  const createFolder = useCallback(
    (path: string) => apiCreateFolder(inVault(), path),
    [inVault]
  );
  const { canvasPath, canvasData, canvasKey, openCanvas, followCanvas, reloadCanvas } = useCanvas(readFile, setCenter, notify);
  useEffect(() => {
    void reloadCanvas();
  }, [refreshKey, reloadCanvas]);
  // The open board follows its file too: its autosave would write the old path back.
  // Stars and recents follow it so they do not point at a file that is gone.
  const followAll = useCallback(
    (from: string, to: string | null) => {
      followPath(from, to);
      followCanvas(from, to);
      followStar(from, to);
      followRecent(from, to);
    },
    [followPath, followCanvas, followStar, followRecent]
  );

  const { knownNotes, resolveNotePath } = useNoteIndex(mdFiles);


  // ---- Open a note (md or canvas) by path ----
  // Like openFile, but says whether the note opened: the tab restore needs it.
  const openNote = useCallback(
    async (path: string, fromHistory = false) => {
      if (path.endsWith(".canvas")) return void (await openCanvas(path));
      setCenter("editor");
      rememberRecent(path);
      const res = await openTab(path, fromHistory);
      if (res.kind === "needs-unlock") setNeedsUnlock(true);
      return res.kind;
    },
    [openTab, rememberRecent, setNeedsUnlock, openCanvas]
  );
  const openFile = useCallback(
    async (path: string, fromHistory = false) => void (await openNote(path, fromHistory)),
    [openNote]
  );

  // Once locked, rescan: search hits, tags and mentions must drop the text
  // they took from encrypted notes, which the locked backend no longer reads.
  useEffect(() => {
    if (needsUnlock && vault) void refreshTree(vault);
  }, [needsUnlock, vault, refreshTree]);

  sealOnLock.current = async () => {
    const closed = await sealTabs(encrypted);
    sealedPaths.current = [...new Set([...sealedPaths.current, ...closed])];
  };

  const navBackClick = () => {
    const p = navBack();
    if (p) openFile(p, true);
  };
  const navForwardClick = () => {
    const p = navForward();
    if (p) openFile(p, true);
  };

  const canvasFlush = useRef<(() => void | Promise<void>) | null>(null);
  /** Writes the open board and every edited note now, before leaving the vault or quitting. */
  const flushAll = useCallback(async () => {
    await canvasFlush.current?.();
    return saveAll();
  }, [saveAll]);
  // Quitting (Cmd+Q, closing the window) waits for this: the autosave may not
  // have written the last typing yet, and encrypted notes keep no draft.
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    listen("quit-requested", async () => {
      await flushAll();
      await quitApp();
    }).then((u) => (gone ? u() : (off = u)));
    return () => {
      gone = true;
      off?.();
    };
  }, [flushAll]);

  // ---- Per-vault tab persistence (save on leave, restore on enter) ----
  const { saveBeforeLeave } = useVaultTabs(vault, tabs, activePath, openNote, setActivePath);


  // ---- File operations (daily note, canvas, templates, export, ...) ----
  const fileOps = useFileOps({
    vault,
    settings: { dailyFolder: settings.dailyFolder, templateFolder: settings.templateFolder },
    resolveNotePath,
    activePath,
    tabs,
    setTabs,
    followPath: followAll,
    setMode,
    refreshTree,
    notify,
    askInput,
    readFile,
    writeFile,
    createFile,
    openFile,
  });
  const {
    openDay, openDailyNote, saveCanvas, createCanvas, createNoteRoot,
    newFromTemplate, exportNote, openWiki, toggleTask, moveNode,
  } = fileOps;

  // ---- File-tree context menu ----
  const { menu, setMenu, runMenuAction } = useMenuActions({
    vault,
    refreshTree,
    notify,
    askInput,
    askConfirm,
    closeTab,
    saveTab,
    followPath: followAll,
    openFile,
    createFile,
    createFolder,
    toggleStar,
    renamePath: (root, from, to) => import("./lib/api").then((m) => m.renamePath(root, from, to)),
  });

  // ---- Slash menu → embed dialog bridge ----
  useEffect(() => {
    const onOpen = () => setEmbedDialog(true);
    window.addEventListener(EMBED_EVENT, onOpen);
    return () => window.removeEventListener(EMBED_EVENT, onOpen);
  }, []);

  // Dismiss the toolbar overflow menu on any outside click.
  useEffect(() => {
    if (!toolbarMenu) return;
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".toolbar-menu-wrap")) {
        setToolbarMenu(false);
      }
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [toolbarMenu]);

  useEffect(() => {
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [setMenu]);

  // ---- Slash menu → embed dialog bridge ----

  // Dates (YYYY-MM-DD) that already have a note — drives the calendar.
  const dailyDates = useMemo(
    () =>
      new Set(
        mdFiles
          .filter(([n]) => /^\d{4}-\d{2}-\d{2}$/.test(n))
          .map(([n]) => n)
      ),
    [mdFiles]
  );

  // ---- Workspaces: save/restore the set of open notes ----
  // Wrapped in useCallback so the `commands` memo below has stable deps and
  // doesn't capture stale closures (bug fix: previously these were plain async
  // functions redefined on every render, and the commands memo disabled the
  // exhaustive-deps lint to hide the staleness).
  const saveWorkspace = useCallback(async () => {
    const name = await askInput("Nome del workspace:");
    if (!name) return;
    saveWorkspaceList(name, tabs.map((t) => t.path));
  }, [askInput, saveWorkspaceList, tabs]);
  const loadWorkspace = useCallback(
    async (name: string) => {
      const paths = loadWorkspaceList(name);
      if (!paths) return;
      for (const p of paths) await openFile(p);
      if (paths.length) setActivePath(paths[paths.length - 1]);
    },
    [loadWorkspaceList, openFile, setActivePath]
  );

  // Note names that live under the template folder.
  const templateFiles = useMemo(() => {
    if (!settings.templateFolder) return [] as [string, string][];
    const frag = `/${settings.templateFolder}/`;
    return mdFiles.filter(([, p]) => p.includes(frag));
  }, [mdFiles, settings.templateFolder]);

  // Read a note's content by name (for transclusion embeds).
  const resolveNote = useCallback(
    async (name: string): Promise<string | null> => {
      const path = resolveNotePath(name, activePath);
      if (!path) return null;
      try {
        return await readFile(path);
      } catch {
        return null;
      }
    },
    [resolveNotePath, activePath, readFile]
  );

  // ---- Search (debounced) ----
  const { search, setSearch, hits } = useSearch(vault, mdFiles, panelOpen("search"), refreshKey);

  // Load tags when the tag panel opens.
  useEffect(() => {
    if (panelOpen("tags") && vault) {
      import("./lib/api").then((m) => m.collectTags(vault)).then(setTags);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, vault, refreshKey]);

  const openGraph = useCallback(() => {
    setCenter("graph");
    if (graphMode === "local") buildLocalGraph(activeTab?.name);
    else buildGraph();
  }, [graphMode, buildLocalGraph, buildGraph, activeTab?.name]);

  useGlobalHotkeys(settings.hotkeys, {
    commands: () => {
      setPaletteCmd(true);
      setPalette(true);
    },
    palette: () => {
      setPaletteCmd(false);
      setPalette((p) => !p);
    },
    terminal: () => featureOn(settings.modules, "terminal", settings.featuresOff) && setShowTerminal((s) => !s),
    daily: openDailyNote,
    settings: () => setShowSettings(true),
  });

  const commands = useMemo(
    () =>
      gateCommands(buildCommands({
        vault,
        workspaces,
        activeTab: activeTab ?? null,
        createNoteRoot,
        createFolder,
        createCanvas,
        openDailyNote,
        openGraph,
        setCenter,
        openPanel,
        saveWorkspace,
        loadWorkspace,
        setShowTerminal,
        toggleTheme,
        memorySaver: settings.memorySaver,
        setMemorySaver: (v) => setSettings({ ...settings, memorySaver: v }),
        exportNote,
        saveTab,
        setShowTrash,
        setShowSettings,
        openVault,
        gitAutoCommit,
        resetTabs,
        askInput,
        refreshTree,
        notify,
        setGitRefresh,
        openFox,
        runAiAction,
      }), settings.modules, (key) =>
        setSettings({ ...settings, ...enableFeature(settings.modules, settings.featuresOff, key) }),
      settings.featuresOff),
    [
      vault, workspaces, activeTab,
      createNoteRoot, createFolder, createCanvas, openDailyNote, openGraph,
      setCenter, openPanel, saveWorkspace, loadWorkspace, setShowTerminal,
      toggleTheme, settings, setSettings, exportNote, saveTab, setShowTrash, setShowSettings,
      openVault, gitAutoCommit, resetTabs, askInput, refreshTree, notify,
      setGitRefresh, openFox, runAiAction,
    ]
  );

  // What the fox may act on. Settings are read live, so two changes in one reply build on each other.
  const settingsRef = useRef(settings);
  // Same live-settings path as the fox tools, so a menu change never overwrites a newer write.
  const saveBarSettings = useCallback(
    (patch: Partial<typeof settings>) => {
      settingsRef.current = { ...settingsRef.current, ...patch };
      setSettings(settingsRef.current);
    },
    [setSettings],
  );
  useEffect(() => {
    settingsRef.current = settings;
    toolDepsRef.current = () =>
      vault
        ? {
            vault,
            get settings() {
              return settingsRef.current;
            },
            setSettings: (patch) => {
              settingsRef.current = { ...settingsRef.current, ...patch };
              setSettings(settingsRef.current);
            },
            commands,
            openFile,
            refreshTree: () => refreshTree(vault),
            followPath: followAll,
          }
        : null;
  });
  // Tell where a module just switched on lives. Compared here so Settings, presets, palette and fox tools all count.
  const prevModulesRef = useRef({ modules: settings.modules, off: settings.featuresOff });
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const prev = prevModulesRef.current;
    prevModulesRef.current = { modules: settings.modules, off: settings.featuresOff };
    const on = newlyOn(prev.modules, prev.off, settings.modules, settings.featuresOff);
    if (on.length === 0) return;
    // Runs after the sync above, so settingsRef holds this render's modules and the save cannot undo them.
    const hidden = settingsRef.current.barHidden;
    const barHidden = unhideSwitchedOn(hidden, prev.modules, prev.off, settings.modules, settings.featuresOff);
    if (barHidden.length !== hidden.length) saveBarSettings({ barHidden });
    notify(on.map((o) => o.message).join(" · "));
    const key = on.find((o) => o.key)?.key;
    if (!key) return;
    clearTimeout(flashTimer.current);
    // Drop to null first so the same key replays its animation.
    setFlashKey(null);
    requestAnimationFrame(() => setFlashKey(key));
    flashTimer.current = setTimeout(() => setFlashKey(null), 1500);
  }, [settings.modules, settings.featuresOff, notify, saveBarSettings]);
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  // Asked once, on top of whatever screen is showing.
  const modulePicker = settings.modules === null && (
    <ModulePicker
      onPick={(modules, ai) => setSettings({ ...settings, modules, aiEnabled: ai })}
    />
  );

  if (!vault) {
    // Avoid flashing the picker while we check whether to auto-open.
    if (!bootstrapped) return <div className="app" />;
    return (
      <>
        <Welcome
          vaults={vaults}
          missing={missingVault}
          autoOpen={settings.autoOpenLastVault}
          onOpenVault={openVault}
          onBrowseLocation={browseVaultLocation}
          onCreateVaultAt={createVaultAt}
          onPickVault={pickVault}
          onForgetVault={forgetVaultEntry}
          onToggleAutoOpen={(v) => setSettings({ ...settings, autoOpenLastVault: v })}
        />
        {modulePicker}
      </>
    );
  }

  /** Common props for both sidebars' panel host. */
  /** Common props for both sidebars' panel host (id is added per-sidebar). */
  const panelHostProps: Omit<import("./components/panels/PanelHost").PanelHostProps, "id"> = {
    vault, tree, activePath, openFile, setMenu, moveNode, encrypted,
    askInput, createFile, createFolder, refreshTree, notify,
    templateFiles, setTemplatePicker, starred, toggleStar, search,
    setSearch, hits, outline, mode, setMode, tags, openPanel,
    dailyDates, openDay, gitRefresh, setGitRefresh,
  };

  const viewItems = barViews(settings.modules, settings.featuresOff, settings.barHidden).map((v) => {
    const run = v.key === "graph" ? openGraph : v.key === "new-canvas" ? createCanvas : () => setCenter(v.key as CenterView);
    // Kanban shows the open note's board, so without one it only explains why it is off.
    return v.key === "kanban" && !activeTab
      ? { ...v, run, disabled: true, title: "Kanban — apri prima una nota", short: "Kanban" }
      : { ...v, run };
  });

  return (
    <>
      <MainShell
        layout={layout}
        applyLayout={applyLayout}
        panelHostProps={panelHostProps}
        sidebarW={sidebarW}
        setSidebarW={setSidebarW}
        rightSidebarW={rightSidebarW}
        setRightSidebarW={setRightSidebarW}
        dark={dark}
        toggleTheme={toggleTheme}
        setShowTerminal={setShowTerminal}
        setShowTrash={setShowTrash}
        setShowSettings={setShowSettings}
        setShowHelp={setShowHelp}
        onHome={onHome}
        fox={fox}
        foxOpen={foxOpen}
        setFoxOpen={setFoxOpen}
        askConfirm={askConfirm}
        vaults={vaults}
        onSwitchVault={onSwitchVault}
        onOpenPalette={() => setPalette(true)}
        center={view}
        graph={graph}
        graphMode={graphMode}
        graphScope={graphScope}
        setGraphMode={setGraphMode}
        buildGraph={buildGraph}
        buildLocalGraph={buildLocalGraph}
        onFitReady={(fit) => { graphFitRef.current = fit; }}
        onFit={() => graphFitRef.current?.()}
        canvasPath={canvasPath}
        canvasKey={canvasKey}
        canvasData={canvasData}
        saveCanvas={saveCanvas}
        canvasFlush={canvasFlush}
        barLabels={settings.barLabels}
        barViews={viewItems}
        flashKey={flashKey}
        onCustomizeBar={(x, y) => setBarMenu({ x, y })}
        mdFiles={mdFiles}
        vault={vault}
        tabs={tabs}
        activePath={activePath}
        activeTab={activeTab}
        pinned={pinned}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        setActivePath={setActivePath}
        setPinned={setPinned}
        closeTab={closeTab}
        onNavBack={navBackClick}
        onNavForward={navForwardClick}
        openFile={openFile}
        recent={recent}
        openDailyNote={openDailyNote}
        mode={mode}
        setMode={setMode}
        editorRef={editorRef}
        toolbarMenu={toolbarMenu}
        setToolbarMenu={setToolbarMenu}
        setCenter={setCenter}
        openInRightPane={openInRightPane}
        exportNote={exportNote}
        saveTab={saveTab}
        settings={settings}
        updateContent={updateContent}
        notify={notify}
        knownNotes={knownNotes}
        resolveNote={resolveNote}
        openWiki={openWiki}
        openPanel={openPanel}
        setSearch={setSearch}
        toggleTask={toggleTask}
        backlinks={backlinks}
        unlinked={unlinked}
        rightTab={rightTab}
        closeRight={closeRight}
        saveRight={saveRight}
        updateRight={updateRight}
        showTerminal={showTerminal}
        termH={termH}
        setTermH={setTermH}
      />
      <AppModals
        palette={palette}
        paletteCmd={paletteCmd}
        commands={commands}
        recent={recent}
        onPaletteClose={() => { setPalette(false); setPaletteCmd(false); }}
        onPickFile={openFile}
        paletteFiles={mdFiles}
        templatePicker={templatePicker}
        templateFiles={templateFiles}
        onTemplatePick={newFromTemplate}
        onTemplateClose={() => setTemplatePicker(false)}
        showTrash={showTrash}
        onTrashClose={() => setShowTrash(false)}
        onTrashChanged={() => refreshTree(vault)}
        showSettings={showSettings}
        settings={settings}
        vault={vault}
        onSettingsSave={(s) => setSettings(s)}
        onSettingsClose={closeSettings}
        onCryptoChanged={() => { setNeedsUnlock(false); void refreshTree(vault); }}
        onBeforeLock={() => sealOnLock.current()}
        menu={menu}
        starred={starred}
        onMenuAction={runMenuAction}
        needsUnlock={needsUnlock}
        onUnlocked={() => {
          setNeedsUnlock(false);
          void refreshTree(vault);
          const reopen = sealedPaths.current;
          sealedPaths.current = [];
          void (async () => {
            for (const p of reopen) await openFile(p);
          })();
        }}
        onSkipUnlock={() => setNeedsUnlock(false)}
        showHelp={showHelp}
        onHelpClose={() => setShowHelp(false)}
        toast={toast}
        onToastClose={dismissToast}
        embedDialog={embedDialog}
        onEmbedCancel={() => setEmbedDialog(false)}
        onEmbedConfirm={() => setEmbedDialog(false)}
        editorRef={editorRef}
        dialog={dialog}
        onDialogCancel={() => closeDialog(null)}
        onDialogConfirm={(v) => closeDialog(v)}
        notify={notify}
        askConfirm={askConfirm}
      />
      {modulePicker}
      {barMenu && (
        <BarCustomize
          {...barMenu}
          views={barViews(settings.modules, settings.featuresOff, [])}
          hidden={settings.barHidden}
          labels={settings.barLabels}
          onHidden={(barHidden) => saveBarSettings({ barHidden })}
          onLabels={(barLabels) => saveBarSettings({ barLabels })}
          onClose={() => setBarMenu(null)}
        />
      )}
    </>
  );
}
