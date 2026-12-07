import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import type { CanvasData } from "./components/views/Canvas";
import Welcome from "./components/shell/Welcome";
import AppModals from "./components/shell/AppModals";
import MainShell from "./components/shell/MainShell";
import {
  loadLayout,
  saveLayout,
  type PanelId,
  type PanelLayout,
} from "./lib/panels";
import { EMBED_EVENT } from "./components/editor/slashComplete";
import { loadVaults, rememberVault, forgetVault, lastVault, composeVaultPath, BENVENUTO_CONTENT, shouldReopenVault, type RecentVault } from "./lib/vaults";
import { matchHotkey } from "./lib/settings";
import { buildCommands } from "./lib/commands";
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
import { useWorkspaces } from "./hooks/useWorkspaces";
import { useOutline } from "./hooks/useOutline";
import { useFileOps } from "./hooks/useFileOps";
import { useMenuActions } from "./hooks/useMenuActions";
import { useVaultTabs } from "./hooks/useVaultTabs";
import { useFoxChat } from "./hooks/useFoxChat";
import { useFoxShell } from "./hooks/useFoxShell";
import { hasLocalAi } from "./lib/platform";
import type { AiAction } from "./lib/aiPrompts";
import "./styles.css";

type CenterView = "editor" | "graph" | "canvas" | "base" | "kanban" | "dashboard" | "repos";
type EditorMode = "live" | "source" | "preview" | "split";

const LS_VAULT = "foxnote.vault";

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
    notify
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
    reloadFromDisk,
    forceReload,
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
  const fox = useFoxChat({
    settings,
    getNote: useCallback(
      () => (activeTab ? { path: activeTab.path, name: activeTab.name, text: activeTab.content } : null),
      [activeTab]
    ),
    getTarget: useCallback(() => editorRef.current?.getAiTarget() ?? null, []),
    applyAi: useCallback((t, result, mode) => editorRef.current?.applyAi(t, result, mode) ?? null, []),
    notify,
  });
  // ---- Local AI: free the model's memory when FoxNote is not in use ----
  useAiUnload(settings, fox.busy);
  const closeFox = useCallback(() => setFoxOpen(false), []);
  const { closeSettings } = useFoxShell({
    recheck: fox.recheck,
    open: foxOpen,
    modalOpen: palette || showSettings || showTrash || showHelp || templatePicker || embedDialog || !!dialog,
    onCloseChat: closeFox,
    onCloseSettings: () => setShowSettings(false),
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

  // Reconcile the active note with disk whenever the watcher reports a vault
  // change (external editor, git pull, sync tool, another FoxNote window).
  // Without this, the in-memory tab would survive until the next autosave and
  // then silently overwrite the external change — a real data-loss path.
  useEffect(() => {
    if (!vault || !activePath) return;
    let cancelled = false;
    (async () => {
      const status = await reloadFromDisk(activePath);
      if (cancelled) return;
      if (status === "dirty") {
        const ok = await askConfirm(
          "La nota attiva è stata modificata esternamente (git pull, un altro editor, " +
            "sincronizzazione…). Ricaricarla? Le modifiche locali non salvate andranno perse."
        );
        if (!cancelled && ok) await forceReload(activePath);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  // ---- Git automation (auto-commit, idle commit, pull on startup) ----
  const { autoCommit: gitAutoCommit } = useGitAutomation(vault, settings, tabs, notify, () =>
    setGitRefresh((n) => n + 1)
  );

  // ---- Graph + derived backlink/outline data ----
  const { graph, scope: graphScope, buildGlobal: buildGraph, buildLocal: buildLocalGraph } = useGraph(vault);
  // Backlinks and mentions are only drawn under the preview: computing them in
  // the other modes was work for nothing on every note change.
  const linksPath = mode === "preview" || mode === "split" ? activePath : null;
  const backlinks = useBacklinks(vault, linksPath, activeTab?.name, mdFiles, refreshKey);
  const unlinked = useUnlinked(vault, linksPath, activeTab?.name, mdFiles);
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

  // note name (lower-case) -> every path with that name, for wikilink
  // resolution. Kept as an array per name (not a single path) because two
  // notes in different folders can share a name — collapsing them into one
  // Map entry made the loser silently unreachable by [[link]], with whichever
  // path the filesystem walk happened to see last winning at random (bug fix).
  const noteIndex = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const [name, path] of mdFiles) {
      const key = name.toLowerCase();
      const arr = m.get(key);
      if (arr) arr.push(path);
      else m.set(key, [path]);
    }
    return m;
  }, [mdFiles]);
  const knownNotes = useMemo(() => new Set([...noteIndex.keys()]), [noteIndex]);

  // Resolve a [[link]]/embed name to a concrete path. When several notes
  // share the name, prefer one in the same folder as the note doing the
  // linking, then the shallowest path, then alphabetical — deterministic
  // instead of arbitrary (bug fix, see noteIndex above).
  const resolveNotePath = useCallback(
    (name: string, fromPath: string | null): string | undefined => {
      const candidates = noteIndex.get(name.toLowerCase().replace(/\.md$/, ""));
      if (!candidates || candidates.length === 0) return undefined;
      if (candidates.length === 1) return candidates[0];
      const dirOf = (p: string) => p.slice(0, p.lastIndexOf("/"));
      if (fromPath) {
        const sameDir = candidates.find((c) => dirOf(c) === dirOf(fromPath));
        if (sameDir) return sameDir;
      }
      return [...candidates].sort((a, b) => {
        const depthDiff = a.split("/").length - b.split("/").length;
        return depthDiff !== 0 ? depthDiff : a.localeCompare(b);
      })[0];
    },
    [noteIndex]
  );

  // Ref filled below by useVaultTabs, once openFile exists. switchToVault and
  // onHome need to save the tabs of the vault being left, but they're defined
  // before openFile (which useVaultTabs depends on) — so they go through a ref.
  const saveTabsRef = useRef<() => void>(() => {});

  /** Switch to a vault folder, recording it in the recent list. */
  const switchToVault = useCallback(
    (path: string) => {
      // Persist the tabs of the vault we are leaving, so returning later
      // (via switcher, Home → reopen, or app restart) brings them back.
      saveTabsRef.current?.();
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

  const openVault = useCallback(async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Apri cartella come vault",
    });
    if (typeof selected === "string") switchToVault(selected);
  }, [switchToVault]);

  const pickVault = useCallback(
    async (path: string) => {
      if (await dirExists(path)) switchToVault(path);
      else setMissingVault(path);
    },
    [switchToVault]
  );

  // Tauri's dialog ha solo un picker di cartella esistente, non un "crea
  // nuova cartella": la vista "Crea vault locale" in Welcome usa questi due
  // passi separati (Sfoglia → posizione, poi nome + Crea) invece del
  // prompt nativo che c'era prima.
  const browseVaultLocation = async (): Promise<string | null> => {
    const dir = await open({
      directory: true,
      multiple: false,
      title: "Scegli la posizione del nuovo vault",
    });
    return typeof dir === "string" ? dir : null;
  };

  // Ritorna un messaggio di errore (o null se ok): la schermata di
  // benvenuto non ha il toast montato (App.tsx la renderizza da sola,
  // senza AppModals, finché non c'è un vault aperto), quindi l'errore va
  // mostrato inline nel form invece che con `notify`.
  const createVaultAt = async (parentDir: string, name: string): Promise<string | null> => {
    let path: string;
    try {
      path = composeVaultPath(parentDir, name);
    } catch (e) {
      return `Nome non valido: ${String(e)}`;
    }
    try {
      // Non il `createFolder` scoped sul vault corrente (qui non c'è ancora
      // nessun vault aperto, quindi il suo `root` sarebbe "" e il controllo
      // "resta dentro il vault" nel backend fallirebbe sempre con ENOENT
      // provando a canonicalizzare una stringa vuota). `parentDir` invece
      // esiste già per davvero (scelto con "Sfoglia"), quindi va bene come
      // root per il controllo.
      await apiCreateFolder(parentDir, path);
      await apiWriteFile(path, `${path}/Benvenuto.md`, BENVENUTO_CONTENT);
      switchToVault(path);
      return null;
    } catch (e) {
      return `Errore nella creazione del vault: ${String(e)}`;
    }
  };

  // On launch: reopen the last vault if `autoOpenLastVault` is on and its
  // folder still exists. This runs after every webview reload (Cmd+R) too:
  // the in-memory React state is wiped, but the last vault path is in
  // localStorage. With the setting off, every launch (and reload) goes to
  // the welcome screen instead — that's the point of the toggle.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const last = lastVault();
      if (shouldReopenVault(last, await dirExists(last?.path ?? ""), settings.autoOpenLastVault)) {
        if (!cancelled) switchToVault(last!.path);
      }
      if (!cancelled) setBootstrapped(true);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Open a note (md or canvas) by path ----
  // In-flight canvas opens keyed by path, to deduplicate concurrent opens
  // (bug fix: two rapid opens of different canvases used to race their
  // readFile/setCanvasData/setCenter calls, leaving path-A paired with
  // data-B). The same problem for markdown tabs is handled inside useTabs.
  const canvasInflight = useRef<Map<string, Promise<void>>>(new Map());
  const openFile = useCallback(
    async (path: string, fromHistory = false) => {
      if (path.endsWith(".canvas")) {
        const existing = canvasInflight.current.get(path);
        if (existing) return existing;
        const promise = (async () => {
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
        })();
        canvasInflight.current.set(path, promise);
        try {
          await promise;
        } finally {
          canvasInflight.current.delete(path);
        }
        return;
      }
      setCenter("editor");
      rememberRecent(path);
      const res = await openTab(path, fromHistory);
      if (res.kind === "needs-unlock") setNeedsUnlock(true);
    },
    [openTab, rememberRecent, setNeedsUnlock, readFile]
  );

  const navBackClick = () => {
    const p = navBack();
    if (p) openFile(p, true);
  };
  const navForwardClick = () => {
    const p = navForward();
    if (p) openFile(p, true);
  };

  // ---- Per-vault tab persistence (save on leave, restore on enter) ----
  const { saveBeforeLeave } = useVaultTabs(vault, tabs, activePath, openFile, setActivePath);
  saveTabsRef.current = saveBeforeLeave;

  /** Home button (ActivityBar left, fondo): salva i tab e torna al welcome. */
  const onHome = useCallback(async () => {
    const dirty = tabs.filter((t) => t.dirty).length;
    if (dirty > 0) {
      const ok = await askConfirm(
        `Hai ${dirty} ${dirty === 1 ? "nota non salvata" : "note non salvate"}. ` +
          `Tornare al menu comunque? Le modifiche restano in FoxNote finché non riapri il vault.`
      );
      if (!ok) return;
    }
    saveBeforeLeave();
    setVault(null);
  }, [tabs, askConfirm, saveBeforeLeave]);

  /**
   * VaultSwitcher callback: cambia vault. Se ci sono tab dirty, chiede
   * conferma prima (i tab non salvati verrebbero persi al reset).
   */
  const onSwitchVault = useCallback(
    async (path: string) => {
      if (path === vault) return;
      const dirty = tabs.filter((t) => t.dirty).length;
      if (dirty > 0) {
        const ok = await askConfirm(
          `Hai ${dirty} ${dirty === 1 ? "nota non salvata" : "note non salvate"} ` +
            `nel vault corrente. Cambiarlo comunque?`
        );
        if (!ok) return;
      }
      switchToVault(path);
    },
    [vault, tabs, askConfirm, switchToVault]
  );

  // ---- File operations (daily note, canvas, templates, export, ...) ----
  const fileOps = useFileOps({
    vault,
    settings: { dailyFolder: settings.dailyFolder, templateFolder: settings.templateFolder },
    resolveNotePath,
    activePath,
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

  const openGraph = useCallback(() => {
    setCenter("graph");
    if (graphMode === "local") buildLocalGraph(activeTab?.name);
    else buildGraph();
  }, [graphMode, buildLocalGraph, buildGraph, activeTab?.name]);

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
        localAi: hasLocalAi(),
        openFox,
        runAiAction,
      }),
    [
      vault, workspaces, activeTab,
      createNoteRoot, createFolder, createCanvas, openDailyNote, openGraph,
      setCenter, openPanel, saveWorkspace, loadWorkspace, setShowTerminal,
      toggleTheme, exportNote, saveTab, setShowTrash, setShowSettings,
      openVault, gitAutoCommit, resetTabs, askInput, refreshTree, notify,
      setGitRefresh, openFox, runAiAction,
    ]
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
        onBrowseLocation={browseVaultLocation}
        onCreateVaultAt={createVaultAt}
        onPickVault={pickVault}
        onForgetVault={(p) => setVaults(forgetVault(p))}
        onToggleAutoOpen={(v) => setSettings({ ...settings, autoOpenLastVault: v })}
      />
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
        center={center}
        graph={graph}
        graphMode={graphMode}
        graphScope={graphScope}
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
        setRightTab={setRightTab}
        saveRight={saveRight}
        updateRight={updateRight}
        showTerminal={showTerminal}
        termH={termH}
        setTermH={setTermH}
        startDrag={startDrag}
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
    </>
  );
}
