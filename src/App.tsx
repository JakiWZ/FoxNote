import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  allowVaultAssets,
  cryptoLock,
  cryptoStatus,
  dirExists,
  createFile as apiCreateFile,
  createFolder as apiCreateFolder,
  writeFile as apiWriteFile,
  searchVault,
} from "./lib/api";
import type { EditorHandle } from "./components/editor/Editor";
import EditorArea from "./components/editor/EditorArea";
// These views are rendered conditionally, so their libraries (highlight.js,
// KaTeX, mermaid, xterm, d3-force) stay out of the startup bundle.
const TerminalPanel = lazy(() => import("./components/terminal/TerminalPanel"));
import TabBar from "./components/shell/TabBar";
import CenterView from "./components/views/CenterView";
import type { CanvasData } from "./components/views/Canvas";
import PanelHost from "./components/panels/PanelHost";
import Welcome from "./components/shell/Welcome";
import Icon from "./components/shell/Icon";
import ActivityBar from "./components/panels/ActivityBar";
import AppModals from "./components/shell/AppModals";
import {
  loadLayout,
  saveLayout,
  movePanel,
  togglePanel,
  type PanelId,
  type PanelLayout,
} from "./lib/panels";
import { EMBED_EVENT } from "./components/editor/slashComplete";
import { loadVaults, rememberVault, forgetVault, lastVault, type RecentVault } from "./lib/vaults";
import { matchHotkey } from "./lib/settings";
import { buildCommands } from "./lib/commands";
import {
  useSettings,
  useToast,
  useDialog,
} from "./state";
import { useVaultTree } from "./hooks/useVaultTree";
import { useCryptoSession } from "./hooks/useCryptoSession";
import { useGitAutomation } from "./hooks/useGitAutomation";
import { useTabs } from "./hooks/useTabs";
import { useGraph } from "./hooks/useGraph";
import { useBacklinks } from "./hooks/useBacklinks";
import { useUnlinked } from "./hooks/useUnlinked";
import { useStarred } from "./hooks/useStarred";
import { useRecent } from "./hooks/useRecent";
import { useWorkspaces } from "./hooks/useWorkspaces";
import { useOutline } from "./hooks/useOutline";
import { useFileOps } from "./hooks/useFileOps";
import { useMenuActions } from "./hooks/useMenuActions";
import "./styles.css";

type CenterView = "editor" | "graph" | "canvas" | "base" | "kanban";
type EditorMode = "live" | "source" | "preview" | "split";

const LS_VAULT = "foxnote.vault";

/** Suspense wrapper for the lazily-loaded views. */
function LazyView({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="lazy-fallback">Caricamento…</div>}>
      {children}
    </Suspense>
  );
}

export default function App() {
  // ---- Cross-cutting context (settings, notifications, dialogs) ----
  const { settings, setSettings, dark, toggleTheme } = useSettings();
  const { toast, notify, dismiss: dismissToast } = useToast();
  const { askInput, askConfirm, state: dialog, close: closeDialog } = useDialog();

  // ---- Vault selection ----
  const [vault, setVault] = useState<string | null>(null);
  const [vaults, setVaults] = useState<RecentVault[]>(() => loadVaults());
  const [missingVault, setMissingVault] = useState<string | null>(null);
  const [bootstrapped, setBootstrapped] = useState(false);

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

  // ---- Search panel ----
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<{ path: string; name: string; line: number; text: string }[]>(
    []
  );

  // ---- Tags panel ----
  const [tags, setTags] = useState<[string, number][]>([]);

  // ---- Canvas view ----
  const [canvasPath, setCanvasPath] = useState<string | null>(null);
  const [canvasData, setCanvasData] = useState<CanvasData>({ nodes: [], edges: [] });

  // ---- Template picker ----
  const [templatePicker, setTemplatePicker] = useState(false);

  // ---- Other top-level modals ----
  const [palette, setPalette] = useState(false);
  const [paletteCmd, setPaletteCmd] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  // ---- Persistent UI state (localStorage-backed hooks) ----
  const { starred, toggle: toggleStar } = useStarred();
  const { recent, remember: rememberRecent } = useRecent();
  const { workspaces, save: saveWorkspaceList, load: loadWorkspaceList } = useWorkspaces();

  // ---- Vault data (tree, mdFiles, encrypted, watcher) ----
  const { tree, mdFiles, encrypted, refreshKey, refresh: refreshTree } = useVaultTree(vault);

  // ---- Crypto session (auto-lock + lock state) ----
  const { needsUnlock, setNeedsUnlock } = useCryptoSession(
    vault,
    settings.autoLockMinutes,
    settings.autoLockOnBlur,
    notify,
    refreshKey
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
    setRightTab,
    openFile: openTab,
    closeTab,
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
  } = useTabs(vault, {
    notify,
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

  // Reset tabs and history when the vault changes.
  useEffect(() => {
    if (vault) resetTabs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault]);

  // ---- Git automation (auto-commit, idle commit, pull on startup) ----
  const { autoCommit: gitAutoCommit } = useGitAutomation(vault, settings, tabs, notify, () =>
    setGitRefresh((n) => n + 1)
  );

  // ---- Graph + derived backlink/outline data ----
  const { graph, buildGlobal: buildGraph, buildLocal: buildLocalGraph } = useGraph(vault);
  const backlinks = useBacklinks(vault, activePath, activeTab?.name, mdFiles, refreshKey);
  const unlinked = useUnlinked(vault, activePath, activeTab?.name, mdFiles);
  const outline = useOutline(activeTab?.content);

  // ---- Helpers bound to the current vault ----
  const vaultRef = useRef<string | null>(vault);
  vaultRef.current = vault;
  const inVault = () => vaultRef.current ?? "";
  const readFile = (path: string) =>
    import("./lib/api").then((m) => m.readFile(inVault(), path));
  const writeFile = (path: string, content: string) =>
    apiWriteFile(inVault(), path, content);
  const createFile = (path: string) => apiCreateFile(inVault(), path);
  const createFolder = (path: string) => apiCreateFolder(inVault(), path);

  // note name (lower-case) -> path, for wikilink resolution
  const noteMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const [name, path] of mdFiles) m.set(name.toLowerCase(), path);
    return m;
  }, [mdFiles]);
  const knownNotes = useMemo(() => new Set([...noteMap.keys()]), [noteMap]);

  /** Switch to a vault folder, recording it in the recent list. */
  const switchToVault = useCallback(
    (path: string) => {
      void allowVaultAssets(path).catch(() => {});
      localStorage.setItem(LS_VAULT, path);
      setVaults(rememberVault(path));
      setMissingVault(null);
      setVault(path);
      void cryptoLock().catch(() => {});
      setNeedsUnlock(false);
      void cryptoStatus(path)
        .then((s) => setNeedsUnlock(s.has_keyfile && !s.unlocked))
        .catch(() => {});
    },
    [setNeedsUnlock]
  );

  const openVault = async () => {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") switchToVault(selected);
  };

  const pickVault = useCallback(
    async (path: string) => {
      if (await dirExists(path)) switchToVault(path);
      else setMissingVault(path);
    },
    [switchToVault]
  );

  const createVault = async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Scegli dove creare il vault",
    });
    if (typeof selected !== "string") return;
    await apiCreateFile(selected, `${selected}/Benvenuto.md`).catch(() => {});
    await apiWriteFile(
      selected,
      `${selected}/Benvenuto.md`,
      "# Benvenuto in FoxNote\n\nQuesta è la tua prima nota. Digita `/` per inserire blocchi.\n"
    ).catch(() => {});
    switchToVault(selected);
  };

  // On launch: reopen the last vault only if the user asked for it and it's still there.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const last = lastVault();
      if (settings.autoOpenLastVault && last && (await dirExists(last.path))) {
        if (!cancelled) switchToVault(last.path);
      }
      if (!cancelled) setBootstrapped(true);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Open a note (md or canvas) by path ----
  const openFile = useCallback(
    async (path: string, fromHistory = false) => {
      if (path.endsWith(".canvas")) {
        const raw = await readFile(path).catch(() => "");
        let data: CanvasData = { nodes: [], edges: [] };
        try {
          const p = JSON.parse(raw);
          data = { nodes: p.nodes ?? [], edges: p.edges ?? [] };
        } catch {
          /* new / empty canvas */
        }
        setCanvasPath(path);
        setCanvasData(data);
        setCenter("canvas");
        return;
      }
      setCenter("editor");
      rememberRecent(path);
      const res = await openTab(path, fromHistory);
      if (res.kind === "needs-unlock") setNeedsUnlock(true);
    },
    [openTab, rememberRecent, setNeedsUnlock]
  );

  const navBackClick = () => {
    const p = navBack();
    if (p) openFile(p, true);
  };
  const navForwardClick = () => {
    const p = navForward();
    if (p) openFile(p, true);
  };

  // ---- File operations (daily note, canvas, templates, export, ...) ----
  const fileOps = useFileOps({
    vault,
    settings: { dailyFolder: settings.dailyFolder, templateFolder: settings.templateFolder },
    noteMap,
    tabs,
    setTabs,
    setActivePath,
    setCenter,
    setCanvasPath,
    setCanvasData,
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
  }, []);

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
  const saveWorkspace = async () => {
    const name = await askInput("Nome del workspace:");
    if (!name) return;
    saveWorkspaceList(name, tabs.map((t) => t.path));
  };
  const loadWorkspace = async (name: string) => {
    const paths = loadWorkspaceList(name);
    if (!paths) return;
    for (const p of paths) await openFile(p);
    if (paths.length) setActivePath(paths[paths.length - 1]);
  };

  // Note names that live under the template folder.
  const templateFiles = useMemo(() => {
    if (!settings.templateFolder) return [] as [string, string][];
    const frag = `/${settings.templateFolder}/`;
    return mdFiles.filter(([, p]) => p.includes(frag));
  }, [mdFiles, settings.templateFolder]);

  // Read a note's content by name (for transclusion embeds).
  const resolveNote = useCallback(
    async (name: string): Promise<string | null> => {
      const path = noteMap.get(name.toLowerCase().replace(/\.md$/, ""));
      if (!path) return null;
      try {
        return await readFile(path);
      } catch {
        return null;
      }
    },
    [noteMap]
  );

  // ---- Search (debounced) ----
  useEffect(() => {
    if (!panelOpen("search") || !vault) return;
    const q = search.trim();
    const h = setTimeout(async () => {
      if (!q) return setHits([]);
      // Operators: file:name, path:frag, tag:foo — otherwise full-text.
      const op = q.match(/^(file|path|tag):(.*)$/i);
      if (op) {
        const kind = op[1].toLowerCase();
        const term = op[2].trim().toLowerCase();
        if (kind === "tag") {
          setHits(await searchVault(vault, "#" + term));
        } else {
          setHits(
            mdFiles
              .filter(([name, path]) =>
                (kind === "file" ? name : path).toLowerCase().includes(term)
              )
              .map(([name, path]) => ({ path, name, line: 0, text: path }))
          );
        }
      } else {
        setHits(await searchVault(vault, q));
      }
    }, 220);
    return () => clearTimeout(h);
  }, [search, layout, vault, mdFiles]);

  // Load tags when the tag panel opens.
  useEffect(() => {
    if (panelOpen("tags") && vault) {
      import("./lib/api").then((m) => m.collectTags(vault)).then(setTags);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, vault, mdFiles]);

  const openGraph = () => {
    setCenter("graph");
    if (graphMode === "local") buildLocalGraph(activeTab?.name);
    else buildGraph();
  };

  // Configurable global hotkeys.
  useEffect(() => {
    const hk = settings.hotkeys;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setPaletteCmd(true);
        setPalette(true);
      } else if (matchHotkey(e, hk.palette)) {
        e.preventDefault();
        setPaletteCmd(false);
        setPalette((p) => !p);
      } else if (matchHotkey(e, hk.terminal)) {
        e.preventDefault();
        setShowTerminal((s) => !s);
      } else if (matchHotkey(e, hk.daily)) {
        e.preventDefault();
        openDailyNote();
      } else if (matchHotkey(e, hk.settings)) {
        e.preventDefault();
        setShowSettings(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  // Generic horizontal/vertical drag-resize helper.
  const startDrag = (
    e: React.MouseEvent,
    axis: "x" | "y",
    set: (v: number) => void,
    invert = false
  ) => {
    e.preventDefault();
    const move = (ev: MouseEvent) => {
      const v = axis === "x" ? ev.clientX : ev.clientY;
      set(invert ? window.innerHeight - v : v);
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const commands = useMemo(
    () =>
      buildCommands({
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
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workspaces, activeTab, vault]
  );

  if (!vault) {
    // Avoid flashing the picker while we check whether to auto-open.
    if (!bootstrapped) return <div className="app" />;
    return (
      <Welcome
        vaults={vaults}
        missing={missingVault}
        autoOpen={settings.autoOpenLastVault}
        onOpenVault={openVault}
        onCreateVault={createVault}
        onPickVault={pickVault}
        onForgetVault={(p) => setVaults(forgetVault(p))}
        onToggleAutoOpen={(v) => setSettings({ ...settings, autoOpenLastVault: v })}
      />
    );
  }

  /** Common props for both sidebars' panel host. */
  const panelHostProps = {
    vault,
    tree,
    activePath,
    openFile,
    setMenu,
    moveNode,
    encrypted,
    askInput,
    createFile,
    createFolder,
    refreshTree,
    notify,
    templateFiles,
    setTemplatePicker,
    starred,
    toggleStar,
    search,
    setSearch,
    hits,
    outline,
    mode,
    setMode,
    tags,
    openPanel,
    dailyDates,
    openDay,
    gitRefresh,
    setGitRefresh,
  };

  return (
    <div className="app">
      <div className="ribbon-row">
        <ActivityBar
          side="left"
          layout={layout}
          onToggle={(id) => applyLayout(togglePanel(layout, id))}
          onMove={(id, to) => applyLayout(movePanel(layout, id, to))}
          extras={
            <>
              <div className="spacer" />
              <button title="Cambia tema" onClick={toggleTheme}>
                <Icon name={dark ? "sun" : "moon"} />
              </button>
              <button title="Terminale" onClick={() => setShowTerminal((v) => !v)}>
                <Icon name="terminal" />
              </button>
              <button title="Cestino" onClick={() => setShowTrash(true)}>
                <Icon name="trash" />
              </button>
              <button title="Impostazioni" onClick={() => setShowSettings(true)}>
                <Icon name="settings" />
              </button>
              <button title="Aiuto" onClick={() => setShowHelp(true)}>
                <Icon name="command" />
              </button>
            </>
          }
        />
        {layout.activeLeft && (
          <>
            <div className="sidepanel" style={{ width: sidebarW }}>
              <PanelHost id={layout.activeLeft} {...panelHostProps} />
            </div>
            <div
              className="resizer-v"
              onMouseDown={(e) =>
                startDrag(e, "x", (v) => setSidebarW(Math.max(160, Math.min(500, v - 46))))
              }
            />
          </>
        )}

        {/* Main area */}
        <div className="main">
          <LazyView>
          <CenterView
            center={center}
            graph={graph}
            graphMode={graphMode}
            setGraphMode={setGraphMode}
            buildGraph={buildGraph}
            buildLocalGraph={buildLocalGraph}
            onFitReady={(fit) => { graphFitRef.current = fit; }}
            onFit={() => graphFitRef.current?.()}
            canvasPath={canvasPath}
            canvasData={canvasData}
            saveCanvas={saveCanvas}
            mdFiles={mdFiles}
            vault={vault}
            readNote={readFile}
            activeTab={activeTab}
            openFile={openFile}
            setCenter={setCenter}
            updateContent={updateContent}
            writeFile={writeFile}
            notify={notify}
            dark={dark}
          />
          {(center === "editor" || (center === "kanban" && !activeTab)) && (
            <>
              <TabBar
                tabs={tabs}
                activePath={activePath}
                pinned={pinned}
                canGoBack={canGoBack}
                canGoForward={canGoForward}
                setActivePath={setActivePath}
                setPinned={setPinned}
                closeTab={closeTab}
                onNavBack={navBackClick}
                onNavForward={navForwardClick}
              />

              {activeTab ? (
              <EditorArea
                activeTab={activeTab}
                mode={mode}
                setMode={setMode}
                editorRef={editorRef}
                toolbarMenu={toolbarMenu}
                setToolbarMenu={setToolbarMenu}
                setCenter={setCenter}
                openInRightPane={openInRightPane}
                exportNote={exportNote}
                saveTab={saveTab}
                vault={vault}
                dark={dark}
                settings={settings}
                mdFiles={mdFiles}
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
                openFile={openFile}
                rightTab={rightTab}
                setRightTab={setRightTab}
                saveRight={saveRight}
                updateRight={updateRight}
              />
              ) : (
                <div className="empty-state">
                  <h2>Nessuna nota aperta</h2>
                  <p>Seleziona una nota dalla barra laterale.</p>
                </div>
              )}
            </>
          )}
          </LazyView>

          {showTerminal && (
            <LazyView>
              <div
                className="resizer-h"
                onMouseDown={(e) =>
                  startDrag(
                    e,
                    "y",
                    (v) => setTermH(Math.max(120, Math.min(600, v + 24))),
                    true
                  )
                }
              />
              <div style={{ height: termH, flexShrink: 0 }}>
                <TerminalPanel cwd={vault} onHide={() => setShowTerminal(false)} />
              </div>
            </LazyView>
          )}
        </div>
        {layout.activeRight && (
          <>
            <div
              className="resizer-v"
              onMouseDown={(e) =>
                startDrag(e, "x", (v) =>
                  setRightSidebarW(
                    Math.max(180, Math.min(560, window.innerWidth - v - 46))
                  )
                )
              }
            />
            <div className="sidepanel sidepanel-right" style={{ width: rightSidebarW }}>
              <PanelHost id={layout.activeRight} {...panelHostProps} />
            </div>
          </>
        )}

        <ActivityBar
          side="right"
          layout={layout}
          onToggle={(id) => applyLayout(togglePanel(layout, id))}
          onMove={(id, to) => applyLayout(movePanel(layout, id, to))}
        />
      </div>

      <AppModals
        mdFilesLength={mdFiles.length}
        activeTab={activeTab}
        onOpenPalette={() => setPalette(true)}
        onToggleTerminal={() => setShowTerminal((s) => !s)}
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
        onSettingsClose={() => setShowSettings(false)}
        onCryptoChanged={() => { setNeedsUnlock(false); void refreshTree(vault); }}
        menu={menu}
        starred={starred}
        onMenuAction={runMenuAction}
        needsUnlock={needsUnlock}
        onUnlocked={() => { setNeedsUnlock(false); void refreshTree(vault); }}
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
    </div>
  );
}
