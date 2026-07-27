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
import FileTree from "./components/panels/FileTree";
import Editor, { type EditorHandle } from "./components/editor/Editor";
// These views are rendered conditionally, so their libraries (highlight.js,
// KaTeX, mermaid, xterm, d3-force) stay out of the startup bundle.
const Preview = lazy(() => import("./components/editor/Preview"));
const GraphView = lazy(() => import("./components/views/GraphView"));
const Canvas = lazy(() => import("./components/views/Canvas"));
const Bases = lazy(() => import("./components/views/Bases"));
const Kanban = lazy(() => import("./components/views/Kanban"));
const Calendar = lazy(() => import("./components/views/Calendar"));
const TerminalPanel = lazy(() => import("./components/terminal/TerminalPanel"));
const GitPanel = lazy(() => import("./components/panels/GitPanel"));
import type { CanvasData } from "./components/views/Canvas";
import CommandPalette from "./components/panels/CommandPalette";
import SettingsModal from "./components/shell/SettingsModal";
import UnlockPanel from "./components/crypto/UnlockPanel";
import TrashModal from "./components/shell/TrashModal";
import Welcome, { HelpPanel } from "./components/shell/Welcome";
import Icon from "./components/shell/Icon";
import ActivityBar from "./components/panels/ActivityBar";
import StarredPanel from "./components/panels/StarredPanel";
import ContextMenu from "./components/shell/ContextMenu";
import { EmbedDialog, InputDialog, ToastBox } from "./components/shell/Dialogs";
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
import { useTabs, draftKey } from "./hooks/useTabs";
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

  // FoxNote notes are always .md — strip any extension the user typed.
  const ensureExt = (name: string) =>
    `${name.trim().replace(/\.[^./\\]+$/, "")}.md`;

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

  /** One panel's chrome + body, rendered by whichever sidebar holds it. */
  const renderPanel = (id: PanelId) => {
    if (id === "starred")
      return (
        <>
          <div className="sidepanel-header">
            <span>Preferiti</span>
          </div>
          <div className="sidepanel-body">
            <StarredPanel
              starred={starred}
              activePath={activePath}
              onOpen={openFile}
              onRemove={toggleStar}
            />
          </div>
        </>
      );
    if (id === "files")
      return (
        <>
          <div className="sidepanel-header">
            <span>{vault.split("/").pop()}</span>
            <div className="actions">
              <button
                title="Nuova nota"
                onClick={async () => {
                  const name = await askInput("Nome della nuova nota:");
                  if (name) {
                    const path = `${vault}/${ensureExt(name)}`;
                    try {
                      await createFile(path);
                      await refreshTree(vault);
                      openFile(path);
                    } catch (e) {
                      notify(`Errore nella creazione della nota: ${String(e)}`);
                    }
                  }
                }}
              >
                <Icon name="plus" size={16} />
              </button>
              <button
                title="Nuova cartella"
                onClick={async () => {
                  const name = await askInput("Nome della cartella:");
                  if (name) {
                    try {
                      await createFolder(`${vault}/${name.trim()}`);
                      await refreshTree(vault);
                    } catch (e) {
                      notify(`Errore nella creazione della cartella: ${String(e)}`);
                    }
                  }
                }}
              >
                <Icon name="folder" size={15} />
              </button>
              {templateFiles.length > 0 && (
                <button
                  title="Nuova nota da template"
                  onClick={() => setTemplatePicker(true)}
                >
                  <Icon name="file" size={15} />
                </button>
              )}
              <button title="Aggiorna" onClick={() => refreshTree(vault)}>
                <Icon name="refresh" size={15} />
              </button>
            </div>
          </div>
          <div className="sidepanel-body" data-folder-path={vault}>
            <FileTree
              nodes={tree}
              activePath={activePath}
              onOpen={openFile}
              onContextMenu={(node, x, y) => setMenu({ node, x, y })}
              onMove={moveNode}
              encrypted={encrypted}
            />
          </div>
        </>
      );
    if (id === "search")
      return (
        <>
          <div className="sidepanel-header">
            <span>Cerca nel vault</span>
          </div>
          <input
            className="search-input"
            placeholder="Cerca…"
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="sidepanel-body">
            {hits.map((h, i) => (
              <div
                key={i}
                className="search-hit"
                onClick={() => openFile(h.path)}
              >
                <div className="file">
                  {h.name.replace(/\.md$/, "")} : {h.line}
                </div>
                <div className="snippet">{h.text}</div>
              </div>
            ))}
            {search && hits.length === 0 && (
              <div className="tree-empty">Nessun risultato</div>
            )}
          </div>
        </>
      );
    if (id === "outline")
      return (
        <>
          <div className="sidepanel-header">
            <span>Struttura</span>
          </div>
          <div className="sidepanel-body">
            {outline.length === 0 ? (
              <div className="tree-empty">Nessun titolo</div>
            ) : (
              outline.map((h, i) => (
                <div
                  key={i}
                  className="outline-item"
                  style={{ paddingLeft: 8 + (h.level - 1) * 14 }}
                  onClick={() => {
                    if (mode === "live" || mode === "source") setMode("split");
                    setTimeout(() => {
                      document
                        .getElementById("h-" + h.slug)
                        ?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }, 60);
                  }}
                >
                  {h.text}
                </div>
              ))
            )}
          </div>
        </>
      );
    if (id === "git")
      return (
        <>
          <div className="sidepanel-header">
            <span>Controllo versione</span>
            <div className="actions">
              <button title="Aggiorna" onClick={() => setGitRefresh((n) => n + 1)}>
                <Icon name="refresh" size={14} />
              </button>
            </div>
          </div>
          <div className="sidepanel-body">
            <LazyView>
              <GitPanel vault={vault} onNotify={notify} refreshKey={gitRefresh} />
            </LazyView>
          </div>
        </>
      );
    if (id === "tags")
      return (
        <>
          <div className="sidepanel-header">
            <span>Tag</span>
          </div>
          <div className="sidepanel-body">
            {tags.length === 0 ? (
              <div className="tree-empty">Nessun tag</div>
            ) : (
              tags.map(([tag, count]) => (
                <div
                  key={tag}
                  className="tag-item"
                  onClick={() => {
                    openPanel("search");
                    setSearch("#" + tag);
                  }}
                >
                  <span>#{tag}</span>
                  <span className="tag-count">{count}</span>
                </div>
              ))
            )}
          </div>
        </>
      );
    if (id === "calendar")
      return (
        <>
          <div className="sidepanel-header">
            <span>Calendario</span>
          </div>
          <div className="sidepanel-body">
            <LazyView>
              <Calendar existing={dailyDates} onOpenDay={openDay} />
            </LazyView>
          </div>
        </>
      );
    return null;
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
              {renderPanel(layout.activeLeft)}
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
          {center === "graph" ? (
            <>
              <div className="tabbar">
                <div className="tab active">
                  <Icon name="graph" size={14} /> Graph view
                </div>
              </div>
              <div className="editor-host">
                <GraphView
                  nodes={graph.nodes}
                  links={graph.links}
                  dark={dark}
                  onOpen={openFile}
                  onFitReady={(fit) => {
                    graphFitRef.current = fit;
                  }}
                >
                  <div className="graph-toggle">
                    <button
                      className={graphMode === "global" ? "active" : ""}
                      onClick={() => {
                        setGraphMode("global");
                        buildGraph();
                      }}
                    >
                      Globale
                    </button>
                    <button
                      className={graphMode === "local" ? "active" : ""}
                      onClick={() => {
                        setGraphMode("local");
                        buildLocalGraph(activeTab?.name);
                      }}
                    >
                      Locale
                    </button>
                    <button
                      title="Adatta il grafo alla vista"
                      onClick={() => graphFitRef.current?.()}
                    >
                      Adatta
                    </button>
                  </div>
                </GraphView>
              </div>
            </>
          ) : center === "canvas" ? (
            <>
              <div className="tabbar">
                <div className="tab active">
                  <Icon name="graph" size={14} />{" "}
                  {canvasPath?.split("/").pop()?.replace(/\.canvas$/, "")}
                </div>
              </div>
              <div className="editor-host">
                <Canvas
                  key={canvasPath ?? "canvas"}
                  data={canvasData}
                  dark={dark}
                  noteNames={mdFiles}
                  onSave={(data) => saveCanvas(data, canvasPath)}
                  onOpenNote={openFile}
                />
              </div>
            </>
          ) : center === "base" ? (
            <>
              <div className="tabbar">
                <div className="tab active">
                  <Icon name="hash" size={14} /> Base
                </div>
              </div>
              <div className="editor-host">
                <Bases
                  noteNames={mdFiles}
                  vault={vault}
                  readNote={readFile}
                  onOpenNote={openFile}
                />
              </div>
            </>
          ) : center === "kanban" && activeTab ? (
            <>
              <div className="tabbar">
                <div className="tab active">
                  <Icon name="list" size={14} /> Kanban · {activeTab.name}
                </div>
                <button
                  className="navbtn"
                  title="Torna all'editor"
                  onClick={() => setCenter("editor")}
                  style={{ marginLeft: 8 }}
                >
                  <Icon name="pen" size={14} />
                </button>
              </div>
              <div className="editor-host">
                <Kanban
                  key={activeTab.path}
                  content={activeTab.content}
                  onChange={(c) => {
                    updateContent(activeTab.path, c);
                    writeFile(activeTab.path, c)
                      .then(() => localStorage.removeItem(draftKey(activeTab.path)))
                      .catch((e) => notify(`Errore nel salvataggio: ${String(e)}`));
                  }}
                />
              </div>
            </>
          ) : (
            <>
              <div className="tabbar">
                <button
                  className="navbtn"
                  disabled={!canGoBack}
                  title="Indietro"
                  onClick={navBackClick}
                >
                  <Icon name="arrowLeft" size={15} />
                </button>
                <button
                  className="navbtn"
                  disabled={!canGoForward}
                  title="Avanti"
                  onClick={navForwardClick}
                >
                  <Icon name="arrowRight" size={15} />
                </button>
                {[...tabs]
                  .sort(
                    (a, b) =>
                      (pinned.has(b.path) ? 1 : 0) - (pinned.has(a.path) ? 1 : 0)
                  )
                  .map((t) => (
                  <div
                    key={t.path}
                    className={"tab" + (t.path === activePath ? " active" : "")}
                    onClick={() => setActivePath(t.path)}
                    onDoubleClick={() =>
                      setPinned((p) => {
                        const n = new Set(p);
                        if (n.has(t.path)) n.delete(t.path);
                        else n.add(t.path);
                        return n;
                      })
                    }
                    title={
                      t.recovered
                        ? "Testo recuperato da una nota danneggiata: ha dei vuoti e non viene salvato da solo"
                        : "Doppio click per fissare/sfissare"
                    }
                  >
                    {t.dirty && <span className="dirty">●</span>}
                    <span>{t.name}</span>
                    {t.recovered && <span className="tab-recovered">recuperata</span>}
                    {pinned.has(t.path) ? (
                      <button
                        className="pin"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPinned((p) => {
                            const n = new Set(p);
                            n.delete(t.path);
                            return n;
                          });
                        }}
                      >
                        <Icon name="pin" size={12} />
                      </button>
                    ) : (
                      <button
                        className="close"
                        onClick={(e) => {
                          e.stopPropagation();
                          closeTab(t.path);
                        }}
                      >
                        <Icon name="x" size={13} />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {activeTab ? (
                <>
                  <div className="editor-toolbar">
                    <div className="mode-switch">
                      {([
                        ["live", "Live"],
                        ["source", "Sorgente"],
                        ["split", "Split"],
                        ["preview", "Anteprima"],
                      ] as const).map(([m, label]) => (
                        <button
                          key={m}
                          className={mode === m ? "active" : ""}
                          onClick={() => setMode(m)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {mode !== "preview" && (
                      <div className="format-group">
                        <button onClick={() => editorRef.current?.wrapSelection("**", "**")} title="Grassetto (⌘B)">
                          <b>B</b>
                        </button>
                        <button onClick={() => editorRef.current?.wrapSelection("*", "*")} title="Corsivo (⌘I)">
                          <i>I</i>
                        </button>
                        <button onClick={() => editorRef.current?.wrapSelection("~~", "~~")} title="Barrato">
                          <s>S</s>
                        </button>
                        <span className="divider" />
                        <button onClick={() => editorRef.current?.toggleLinePrefix("# ")} title="Titolo 1">
                          H1
                        </button>
                        <button onClick={() => editorRef.current?.toggleLinePrefix("## ")} title="Titolo 2">
                          H2
                        </button>
                        <button onClick={() => editorRef.current?.toggleLinePrefix("### ")} title="Titolo 3">
                          H3
                        </button>
                        <span className="divider" />
                        <button onClick={() => editorRef.current?.toggleLinePrefix("- ")} title="Elenco">
                          <Icon name="list" size={15} />
                        </button>
                        <button onClick={() => editorRef.current?.toggleLinePrefix("- [ ] ")} title="Attività">
                          <Icon name="task" size={15} />
                        </button>
                        <button onClick={() => editorRef.current?.toggleLinePrefix("> ")} title="Citazione">
                          <Icon name="quote" size={15} />
                        </button>
                        <span className="divider" />
                        <button onClick={() => editorRef.current?.wrapSelection("`", "`")} title="Codice">
                          <Icon name="code" size={15} />
                        </button>
                        <button onClick={() => editorRef.current?.wrapSelection("==", "==")} title="Evidenzia">
                          <Icon name="highlight" size={15} />
                        </button>
                        <button onClick={() => editorRef.current?.insertBlock("[$]()")} title="Link">
                          <Icon name="link" size={15} />
                        </button>
                      </div>
                    )}
                    <span className="spacer" />
                    <div className="toolbar-menu-wrap">
                      <button
                        title="Altre azioni"
                        onClick={() => setToolbarMenu((v) => !v)}
                      >
                        <Icon name="more" size={16} />
                      </button>
                      {toolbarMenu && (
                        <div className="toolbar-menu">
                          <button
                            onClick={() => {
                              setToolbarMenu(false);
                              setCenter("kanban");
                            }}
                          >
                            <Icon name="list" size={14} /> Vista Kanban
                          </button>
                          <button
                            onClick={() => {
                              setToolbarMenu(false);
                              openInRightPane(activeTab);
                            }}
                          >
                            <Icon name="split" size={14} /> Apri a lato
                          </button>
                          <span className="menu-divider" />
                          <button
                            onClick={() => {
                              setToolbarMenu(false);
                              exportNote("html", activeTab);
                            }}
                          >
                            <Icon name="download" size={14} /> Esporta HTML
                          </button>
                          <button
                            onClick={() => {
                              setToolbarMenu(false);
                              exportNote("pdf", activeTab);
                            }}
                          >
                            <Icon name="download" size={14} /> Esporta PDF
                          </button>
                        </div>
                      )}
                    </div>
                    <button onClick={() => saveTab()} title="Salva (⌘S)">
                      <Icon name="save" size={14} /> Salva
                    </button>
                  </div>
                  <div className="editor-host">
                    {mode !== "preview" && (
                      <div className="editor-pane">
                        <Editor
                          ref={editorRef}
                          key={activeTab.path}
                          path={activeTab.path}
                          content={activeTab.content}
                          dark={dark}
                          live={mode === "live"}
                          vault={vault}
                          getNoteNames={() => mdFiles.map(([n]) => n)}
                          onChange={(v) => updateContent(activeTab.path, v)}
                          onSave={() => saveTab(activeTab.path)}
                          onNotify={notify}
                          wrap={settings.wrap}
                          lineNumbers={settings.lineNumbers}
                        />
                      </div>
                    )}
                    {(mode === "preview" || mode === "split") && (
                      <div className="editor-pane" style={{ borderLeft: mode === "split" ? "1px solid var(--border)" : undefined }}>
                        <Preview
                          content={activeTab.content}
                          vault={vault}
                          knownNotes={knownNotes}
                          resolveNote={resolveNote}
                          onWikiClick={openWiki}
                          onTagClick={(tag) => {
                            openPanel("search");
                            setSearch("#" + tag);
                          }}
                          onToggleTask={(idx) => toggleTask(activeTab.path, idx)}
                        />
                        {backlinks.length > 0 && (
                          <div className="backlinks">
                            <div className="backlinks-header">
                              <Icon name="link" size={13} /> {backlinks.length} backlink
                            </div>
                            {backlinks.map((b) => (
                              <div
                                key={b.path}
                                className="search-hit"
                                onClick={() => openFile(b.path)}
                              >
                                <div className="file">{b.name}</div>
                              </div>
                            ))}
                          </div>
                        )}
                        {unlinked.length > 0 && (
                          <div className="backlinks">
                            <div className="backlinks-header">
                              {unlinked.length} menzioni non collegate
                            </div>
                            {unlinked.map((h, i) => (
                              <div
                                key={i}
                                className="search-hit"
                                onClick={() => openFile(h.path)}
                              >
                                <div className="file">
                                  {h.name.replace(/\.md$/, "")} : {h.line}
                                </div>
                                <div className="snippet">{h.text}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {rightTab && (
                      <div
                        className="editor-pane"
                        style={{ borderLeft: "1px solid var(--border)" }}
                      >
                        <div className="editor-toolbar">
                          <span style={{ fontSize: 12, color: "var(--text-muted)", padding: "4px 8px" }}>
                            {rightTab.dirty && (
                              <span className="dirty">● </span>
                            )}
                            {rightTab.name}
                          </span>
                          <span className="spacer" />
                          <button onClick={saveRight} title="Salva (⌘S)">
                            <Icon name="save" size={14} /> Salva
                          </button>
                          <button onClick={() => setRightTab(null)} title="Chiudi riquadro">
                            <Icon name="x" size={14} />
                          </button>
                        </div>
                        <Editor
                          key={"right-" + rightTab.path}
                          path={rightTab.path}
                          content={rightTab.content}
                          dark={dark}
                          live
                          vault={vault}
                          onNotify={notify}
                          getNoteNames={() => mdFiles.map(([n]) => n)}
                          onChange={updateRight}
                          onSave={saveRight}
                        />
                      </div>
                    )}
                  </div>
                </>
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
              {renderPanel(layout.activeRight)}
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

      {/* Status bar */}
      <div className="statusbar">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "var(--accent)" }}>
          <Icon name="fox" size={13} /> FoxNote
        </span>
        <span>{mdFiles.length} note</span>
        {activeTab && (
          <span>
            {activeTab.content.length} caratteri ·{" "}
            {activeTab.content.split(/\s+/).filter(Boolean).length} parole
          </span>
        )}
        <span className="spacer" style={{ flex: 1 }} />
        <span className="clickable statusitem" onClick={() => setPalette(true)}>
          <Icon name="command" size={12} /> Apri nota
        </span>
        <span
          className="clickable statusitem"
          onClick={() => setShowTerminal((s) => !s)}
        >
          <Icon name="terminal" size={12} /> Terminale
        </span>
      </div>

      {/* Command palette */}
      {palette && (
        <CommandPalette
          files={mdFiles}
          onPick={openFile}
          commands={commands}
          commandMode={paletteCmd}
          recent={recent}
          onClose={() => {
            setPalette(false);
            setPaletteCmd(false);
          }}
        />
      )}

      {/* Template picker */}
      {templatePicker && (
        <CommandPalette
          files={templateFiles}
          onPick={newFromTemplate}
          onClose={() => setTemplatePicker(false)}
        />
      )}

      {/* Trash */}
      {showTrash && (
        <TrashModal
          vault={vault}
          onChanged={() => refreshTree(vault)}
          onClose={() => setShowTrash(false)}
          confirm={askConfirm}
          notify={notify}
        />
      )}

      {/* Settings */}
      {showSettings && (
        <SettingsModal
          settings={settings}
          onSave={(s) => setSettings(s)}
          onClose={() => setShowSettings(false)}
          vault={vault}
          onCryptoChanged={() => {
            setNeedsUnlock(false);
            void refreshTree(vault);
          }}
        />
      )}

      {/* Context menu */}
      {menu && (
        <ContextMenu
          node={menu.node}
          x={menu.x}
          y={menu.y}
          starred={starred}
          onAction={runMenuAction}
        />
      )}

      {/* Unlock screen for a vault that has encryption turned on */}
      {needsUnlock && vault && (
        <UnlockPanel
          vault={vault}
          onUnlocked={() => {
            setNeedsUnlock(false);
            void refreshTree(vault);
          }}
          onSkip={() => setNeedsUnlock(false)}
        />
      )}

      {/* Help / shortcuts reference */}
      {showHelp && (
        <HelpPanel settings={settings} onClose={() => setShowHelp(false)} />
      )}

      {/* Transient error/notification toast */}
      {toast && <ToastBox msg={toast} onClose={dismissToast} />}

      {/* In-app prompt / confirm (native JS dialogs are blocked in WKWebView) */}
      {embedDialog && (
        <EmbedDialog
          onCancel={() => setEmbedDialog(false)}
          onConfirm={(url) => {
            setEmbedDialog(false);
            editorRef.current?.insertBlock("```embed\n" + url + "\n```\n$");
          }}
        />
      )}
      {dialog && (
        <InputDialog
          key={dialog.title}
          kind={dialog.kind}
          title={dialog.title}
          initial={dialog.initial}
          onCancel={() => closeDialog(null)}
          onConfirm={(v) => closeDialog(v)}
        />
      )}
    </div>
  );
}
