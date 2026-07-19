import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import {
  listDir,
  readFile,
  writeFile,
  createFile,
  createFolder,
  renamePath,
  renameNote,
  renameFile,
  movePath,
  deletePath,
  watchVault,
  searchVault,
  listMarkdownFiles,
  collectTags,
  unlinkedMentions,
  type FileNode,
  type SearchHit,
} from "./lib/api";
import FileTree from "./components/FileTree";
import Editor from "./components/Editor";
import Preview from "./components/Preview";
import GraphView, { type GraphNode, type GraphLink } from "./components/GraphView";
import TerminalPanel from "./components/TerminalPanel";
import CommandPalette from "./components/CommandPalette";
import SettingsModal from "./components/SettingsModal";
import TrashModal from "./components/TrashModal";
import Icon from "./components/Icon";
import {
  loadSettings,
  saveSettings,
  matchHotkey,
  type Settings,
} from "./lib/settings";
import "./styles.css";

interface Tab {
  path: string;
  name: string;
  content: string;
  dirty: boolean;
}
type SidePanel = "files" | "search" | "outline" | "tags";
type CenterView = "editor" | "graph";
type EditorMode = "live" | "source" | "preview" | "split";

const LS_VAULT = "foxnote.vault";
const LS_THEME = "foxnote.theme";

export default function App() {
  const [vault, setVault] = useState<string | null>(
    () => localStorage.getItem(LS_VAULT)
  );
  const [tree, setTree] = useState<FileNode[]>([]);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [pinned, setPinned] = useState<Set<string>>(new Set());
  const [rightTab, setRightTab] = useState<Tab | null>(null);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [side, setSide] = useState<SidePanel>("files");
  const [center, setCenter] = useState<CenterView>("editor");
  const [graphMode, setGraphMode] = useState<"global" | "local">("global");
  const [mode, setMode] = useState<EditorMode>("live");
  const [showTerminal, setShowTerminal] = useState(false);
  const [dark, setDark] = useState(
    () => (localStorage.getItem(LS_THEME) ?? "dark") === "dark"
  );

  const [mdFiles, setMdFiles] = useState<[string, string][]>([]);
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [graph, setGraph] = useState<{ nodes: GraphNode[]; links: GraphLink[] }>({
    nodes: [],
    links: [],
  });
  const [menu, setMenu] = useState<{ node: FileNode; x: number; y: number } | null>(
    null
  );
  const [palette, setPalette] = useState(false);
  const [templatePicker, setTemplatePicker] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [sidebarW, setSidebarW] = useState(260);
  const [termH, setTermH] = useState(260);
  const [backlinks, setBacklinks] = useState<{ name: string; path: string }[]>([]);
  const [unlinked, setUnlinked] = useState<SearchHit[]>([]);
  const [tags, setTags] = useState<[string, number][]>([]);
  const [starred, setStarred] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("foxnote.starred") || "[]");
    } catch {
      return [];
    }
  });
  const toggleStar = (path: string) => {
    setStarred((s) => {
      const next = s.includes(path) ? s.filter((p) => p !== path) : [...s, path];
      localStorage.setItem("foxnote.starred", JSON.stringify(next));
      return next;
    });
  };

  const activeTab = tabs.find((t) => t.path === activePath) ?? null;

  // note name (lower-case) -> path, for wikilink resolution
  const noteMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const [name, path] of mdFiles) m.set(name.toLowerCase(), path);
    return m;
  }, [mdFiles]);
  const knownNotes = useMemo(
    () => new Set([...noteMap.keys()]),
    [noteMap]
  );

  // Headings of the active note, for the outline panel.
  const outline = useMemo(() => {
    if (!activeTab) return [] as { level: number; text: string; slug: string }[];
    const items: { level: number; text: string; slug: string }[] = [];
    for (const line of activeTab.content.split("\n")) {
      const m = line.match(/^(#{1,6})\s+(.*)$/);
      if (m) {
        const text = m[2].trim();
        items.push({
          level: m[1].length,
          text,
          slug: text.toLowerCase().replace(/[^\w]+/g, "-").replace(/^-|-$/g, ""),
        });
      }
    }
    return items;
  }, [activeTab]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    localStorage.setItem(LS_THEME, dark ? "dark" : "light");
  }, [dark]);

  // Apply the configurable accent colour as CSS variables.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--accent", settings.accent);
    // Derive a translucent variant for hover/background tints.
    const hex = settings.accent.replace("#", "");
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    root.style.setProperty("--accent-soft", `rgba(${r}, ${g}, ${b}, 0.15)`);
  }, [settings.accent]);

  const refreshTree = useCallback(async (root: string) => {
    setTree(await listDir(root));
    setMdFiles(await listMarkdownFiles(root));
  }, []);

  useEffect(() => {
    if (vault) refreshTree(vault);
  }, [vault, refreshTree]);

  // Watch the vault on disk and refresh the tree (debounced) on external edits.
  const watchTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!vault) return;
    watchVault(vault).catch(() => {});
    let unlisten: (() => void) | undefined;
    listen("vault_changed", () => {
      clearTimeout(watchTimer.current);
      watchTimer.current = window.setTimeout(() => refreshTree(vault), 400);
    }).then((u) => (unlisten = u));
    return () => unlisten?.();
  }, [vault, refreshTree]);

  const openVault = async () => {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected === "string") {
      localStorage.setItem(LS_VAULT, selected);
      setVault(selected);
      setTabs([]);
      setActivePath(null);
    }
  };

  // ---- Navigation history (back/forward) ----
  const historyRef = useRef<string[]>([]);
  const histIdxRef = useRef(-1);
  const [, setHistVer] = useState(0);

  const pushHistory = useCallback((path: string) => {
    if (historyRef.current[histIdxRef.current] === path) return;
    historyRef.current = historyRef.current.slice(0, histIdxRef.current + 1);
    historyRef.current.push(path);
    histIdxRef.current = historyRef.current.length - 1;
    setHistVer((v) => v + 1);
  }, []);

  const openFile = useCallback(
    async (path: string, fromHistory = false) => {
      if (!path.endsWith(".md")) return; // only edit markdown for now
      setCenter("editor");
      if (!fromHistory) pushHistory(path);
      const existing = tabs.find((t) => t.path === path);
      if (existing) {
        setActivePath(path);
        return;
      }
      const content = await readFile(path);
      const name = path.split("/").pop()!.replace(/\.md$/, "");
      setTabs((ts) => [...ts, { path, name, content, dirty: false }]);
      setActivePath(path);
    },
    [tabs, pushHistory]
  );

  const navBack = () => {
    if (histIdxRef.current > 0) {
      histIdxRef.current -= 1;
      setHistVer((v) => v + 1);
      openFile(historyRef.current[histIdxRef.current], true);
    }
  };
  const navForward = () => {
    if (histIdxRef.current < historyRef.current.length - 1) {
      histIdxRef.current += 1;
      setHistVer((v) => v + 1);
      openFile(historyRef.current[histIdxRef.current], true);
    }
  };

  const updateContent = (path: string, content: string) => {
    setTabs((ts) =>
      ts.map((t) => (t.path === path ? { ...t, content, dirty: true } : t))
    );
  };

  const saveTab = useCallback(
    async (path?: string) => {
      const p = path ?? activePath;
      if (!p) return;
      const tab = tabs.find((t) => t.path === p);
      if (!tab) return;
      await writeFile(p, tab.content);
      setTabs((ts) =>
        ts.map((t) => (t.path === p ? { ...t, dirty: false } : t))
      );
      if (vault) listMarkdownFiles(vault).then(setMdFiles);
    },
    [activePath, tabs, vault]
  );

  // Flip the Nth `- [ ]` / `- [x]` checkbox in the active note and save.
  const toggleTask = (path: string, index: number) => {
    const tab = tabs.find((t) => t.path === path);
    if (!tab) return;
    let n = -1;
    const next = tab.content.replace(/- \[( |x|X)\]/g, (m, mark) => {
      n++;
      if (n !== index) return m;
      return mark.trim() === "" ? "- [x]" : "- [ ]";
    });
    setTabs((ts) => ts.map((t) => (t.path === path ? { ...t, content: next } : t)));
    writeFile(path, next);
  };

  // Open (creating if needed) today's daily note: YYYY-MM-DD.md.
  const openDailyNote = async () => {
    if (!vault) return;
    const today = new Date().toISOString().slice(0, 10);
    const folder = settings.dailyFolder ? `${vault}/${settings.dailyFolder}` : vault;
    const path = `${folder}/${today}.md`;
    const existing = noteMap.get(today.toLowerCase());
    if (!existing) {
      await createFile(path);
      await writeFile(path, `# ${today}\n\n`);
      await refreshTree(vault);
    }
    openFile(existing ?? path);
  };

  // Note names that live under the template folder.
  const templateFiles = useMemo(() => {
    if (!settings.templateFolder) return [] as [string, string][];
    const frag = `/${settings.templateFolder}/`;
    return mdFiles.filter(([, p]) => p.includes(frag));
  }, [mdFiles, settings.templateFolder]);

  // Create a new note from a template, substituting {{date}} and {{title}}.
  const newFromTemplate = async (templatePath: string) => {
    if (!vault) return;
    const name = prompt("Nome della nuova nota:");
    if (!name) return;
    const tpl = await readFile(templatePath);
    const today = new Date().toISOString().slice(0, 10);
    const content = tpl
      .replace(/\{\{date\}\}/g, today)
      .replace(/\{\{title\}\}/g, name);
    const path = `${vault}/${name}.md`;
    await createFile(path);
    await writeFile(path, content);
    await refreshTree(vault);
    openFile(path);
  };

  // Open the active note in a second, independent pane on the right.
  const openInRightPane = async () => {
    if (!activeTab) return;
    setRightTab({ ...activeTab });
  };
  const saveRight = async () => {
    if (!rightTab) return;
    await writeFile(rightTab.path, rightTab.content);
    setRightTab({ ...rightTab, dirty: false });
    // Reflect the change in the left pane if the same note is open there.
    setTabs((ts) =>
      ts.map((t) =>
        t.path === rightTab.path ? { ...t, content: rightTab.content, dirty: false } : t
      )
    );
  };

  // Export the active note. HTML writes a standalone file; PDF uses print.
  const exportNote = async (fmt: "html" | "pdf") => {
    if (!activeTab) return;
    setMode("preview");
    await new Promise((r) => setTimeout(r, 250));
    if (fmt === "pdf") {
      window.print();
      return;
    }
    const inner = document.querySelector(".preview")?.innerHTML ?? "";
    const doc = `<!doctype html><html><head><meta charset="utf-8"><title>${activeTab.name}</title><style>body{font-family:-apple-system,sans-serif;max-width:820px;margin:40px auto;padding:0 24px;line-height:1.7;color:#222}pre{background:#f4f4f4;padding:14px;border-radius:8px;overflow-x:auto}code{font-family:monospace}blockquote{border-left:3px solid #e07b39;padding-left:14px;color:#666}img{max-width:100%}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:6px 10px}</style></head><body>${inner}</body></html>`;
    const path = await save({
      defaultPath: `${activeTab.name}.html`,
      filters: [{ name: "HTML", extensions: ["html"] }],
    });
    if (path) await writeFile(path, doc);
  };

  const closeTab = (path: string) => {
    setTabs((ts) => {
      const next = ts.filter((t) => t.path !== path);
      if (path === activePath)
        setActivePath(next.length ? next[next.length - 1].path : null);
      return next;
    });
  };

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

  // Resolve a [[wikilink]]: open existing note or create it in the vault root.
  const openWiki = async (name: string) => {
    const found = noteMap.get(name.toLowerCase());
    if (found) {
      openFile(found);
    } else if (vault) {
      const path = `${vault}/${name}.md`;
      await createFile(path);
      await refreshTree(vault);
      openFile(path);
    }
  };

  // ---- Search (debounced) ----
  useEffect(() => {
    if (side !== "search" || !vault) return;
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
  }, [search, side, vault, mdFiles]);

  // Load tags when the tag panel opens.
  useEffect(() => {
    if (side === "tags" && vault) collectTags(vault).then(setTags);
  }, [side, vault, mdFiles]);

  // ---- Build graph on demand ----
  const buildGraph = useCallback(async () => {
    if (!vault) return;
    const files = await listMarkdownFiles(vault);
    const nameToId = new Map<string, string>();
    const nodes: GraphNode[] = files.map(([name, path]) => {
      const id = name.toLowerCase();
      nameToId.set(id, id);
      return { id, label: name, path };
    });
    const nodeSet = new Set(nodes.map((n) => n.id));
    const links: GraphLink[] = [];
    for (const [, path] of files) {
      const content = await readFile(path);
      const from = path.split("/").pop()!.replace(/\.md$/, "").toLowerCase();
      const re = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
      let m: RegExpExecArray | null;
      const seen = new Set<string>();
      while ((m = re.exec(content))) {
        const to = m[1].trim().toLowerCase();
        if (nodeSet.has(to) && to !== from && !seen.has(to)) {
          seen.add(to);
          links.push({ source: from, target: to });
        }
      }
    }
    setGraph({ nodes, links });
  }, [vault]);

  // Local graph: the active note plus its direct neighbours (out-links + backlinks).
  const buildLocalGraph = useCallback(async () => {
    if (!vault || !activeTab) return setGraph({ nodes: [], links: [] });
    const files = await listMarkdownFiles(vault);
    const center = activeTab.name.toLowerCase();
    const idToPath = new Map(files.map(([n, p]) => [n.toLowerCase(), p]));
    const nodeSet = new Set<string>([center]);
    const links: GraphLink[] = [];
    for (const [, path] of files) {
      const content = await readFile(path);
      const from = path.split("/").pop()!.replace(/\.md$/, "").toLowerCase();
      const re = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(content))) {
        const to = m[1].trim().toLowerCase();
        if (!idToPath.has(to)) continue;
        if (from === center || to === center) {
          nodeSet.add(from);
          nodeSet.add(to);
          links.push({ source: from, target: to });
        }
      }
    }
    const nodes: GraphNode[] = [...nodeSet].map((id) => ({
      id,
      label: id,
      path: idToPath.get(id) || "",
    }));
    setGraph({ nodes, links: links.filter((l) => l.source !== l.target) });
  }, [vault, activeTab]);

  const openGraph = () => {
    setCenter("graph");
    if (graphMode === "local") buildLocalGraph();
    else buildGraph();
  };

  // Move a file/folder into another directory (drag & drop).
  const moveNode = async (from: string, toDir: string) => {
    if (!vault) return;
    try {
      const newPath = await movePath(vault, from, toDir);
      setTabs((ts) =>
        ts.map((t) =>
          t.path === from
            ? { ...t, path: newPath }
            : t
        )
      );
      setActivePath((p) => (p === from ? newPath : p));
      await refreshTree(vault);
    } catch (e) {
      alert(String(e));
    }
  };

  // ---- File tree context menu actions ----
  const runMenuAction = async (action: string) => {
    if (!menu || !vault) return;
    const node = menu.node;
    const dir = node.is_dir
      ? node.path
      : node.path.slice(0, node.path.lastIndexOf("/"));
    setMenu(null);
    if (action === "star") {
      toggleStar(node.path);
      return;
    }
    if (action === "new-note") {
      const name = prompt("Nome della nuova nota:");
      if (name) {
        const path = `${dir}/${name}.md`;
        await createFile(path);
        await refreshTree(vault);
        openFile(path);
      }
    } else if (action === "new-folder") {
      const name = prompt("Nome della cartella:");
      if (name) {
        await createFolder(`${dir}/${name}`);
        await refreshTree(vault);
      }
    } else if (action === "rename") {
      const cur = node.path.split("/").pop()!;
      if (node.is_dir) {
        const name = prompt("Rinomina cartella:", cur);
        if (name && name !== cur) {
          await renamePath(node.path, `${dir}/${name}`);
          closeTab(node.path);
          await refreshTree(vault);
        }
      } else if (cur.endsWith(".md")) {
        const curStem = cur.replace(/\.md$/, "");
        const name = prompt("Rinomina nota (i link verranno aggiornati):", curStem);
        if (name && name !== curStem) {
          const newPath = await renameNote(vault, node.path, name);
          closeTab(node.path);
          await refreshTree(vault);
          openFile(newPath);
        }
      } else {
        // Non-note file (e.g. image): update embeds/relative paths too.
        const name = prompt("Rinomina file (embed e path verranno aggiornati):", cur);
        if (name && name !== cur) {
          await renameFile(vault, node.path, name);
          await refreshTree(vault);
        }
      }
    } else if (action === "delete") {
      if (confirm(`Spostare "${node.name}" nel cestino (.trash)?`)) {
        await deletePath(vault, node.path);
        closeTab(node.path);
        await refreshTree(vault);
      }
    }
  };

  useEffect(() => {
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  // Configurable global hotkeys.
  useEffect(() => {
    const hk = settings.hotkeys;
    const onKey = (e: KeyboardEvent) => {
      if (matchHotkey(e, hk.palette)) {
        e.preventDefault();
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

  // Compute backlinks for the active note (which notes link to it).
  useEffect(() => {
    if (!activeTab) {
      setBacklinks([]);
      return;
    }
    const target = activeTab.name.toLowerCase();
    let cancelled = false;
    (async () => {
      const found: { name: string; path: string }[] = [];
      for (const [name, path] of mdFiles) {
        if (path === activeTab.path) continue;
        try {
          const content = await readFile(path);
          const re = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
          let m: RegExpExecArray | null;
          while ((m = re.exec(content))) {
            if (m[1].trim().toLowerCase() === target) {
              found.push({ name, path });
              break;
            }
          }
        } catch {
          /* ignore unreadable files */
        }
      }
      if (!cancelled) setBacklinks(found);
    })();
    return () => {
      cancelled = true;
    };
  }, [activePath, mdFiles]);

  // Unlinked mentions: plain-text occurrences of the note name elsewhere.
  useEffect(() => {
    if (!activeTab || !vault) {
      setUnlinked([]);
      return;
    }
    let cancelled = false;
    unlinkedMentions(vault, activeTab.name, activeTab.path)
      .then((h) => !cancelled && setUnlinked(h))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activePath, vault, mdFiles]);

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

  if (!vault) {
    return (
      <div className="app">
        <div className="empty-state">
          <div style={{ color: "var(--accent)" }}>
            <Icon name="fox" size={56} />
          </div>
          <h2>FoxNote</h2>
          <p>Apri una cartella per iniziare il tuo vault.</p>
          <button onClick={openVault}>Apri cartella…</button>
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <div className="ribbon-row">
        {/* Activity bar */}
        <div className="activitybar">
          <button
            className={side === "files" && center === "editor" ? "active" : ""}
            title="File"
            onClick={() => {
              setSide("files");
              setCenter("editor");
            }}
          >
            <Icon name="files" />
          </button>
          <button
            className={side === "search" ? "active" : ""}
            title="Cerca"
            onClick={() => setSide("search")}
          >
            <Icon name="search" />
          </button>
          <button
            className={side === "outline" ? "active" : ""}
            title="Struttura (titoli)"
            onClick={() => {
              setSide("outline");
              setCenter("editor");
            }}
          >
            <Icon name="list" />
          </button>
          <button
            className={side === "tags" ? "active" : ""}
            title="Tag"
            onClick={() => {
              setSide("tags");
              setCenter("editor");
            }}
          >
            <Icon name="hash" />
          </button>
          <button
            className={center === "graph" ? "active" : ""}
            title="Graph view"
            onClick={openGraph}
          >
            <Icon name="graph" />
          </button>
          <button title="Nota di oggi" onClick={openDailyNote}>
            <Icon name="calendar" />
          </button>
          <div className="spacer" />
          <button title="Cambia tema" onClick={() => setDark((d) => !d)}>
            <Icon name={dark ? "sun" : "moon"} />
          </button>
          <button
            className={showTerminal ? "active" : ""}
            title="Terminale"
            onClick={() => setShowTerminal((s) => !s)}
          >
            <Icon name="terminal" />
          </button>
          <button title="Cestino" onClick={() => setShowTrash(true)}>
            <Icon name="trash" />
          </button>
          <button title="Impostazioni" onClick={() => setShowSettings(true)}>
            <Icon name="settings" />
          </button>
          <button title="Apri altro vault" onClick={openVault}>
            <Icon name="folder" />
          </button>
        </div>

        {/* Side panel */}
        <div className="sidepanel" style={{ width: sidebarW }}>
          {side === "files" ? (
            <>
              <div className="sidepanel-header">
                <span>{vault.split("/").pop()}</span>
                <div className="actions">
                  <button
                    title="Nuova nota"
                    onClick={async () => {
                      const name = prompt("Nome della nuova nota:");
                      if (name) {
                        const path = `${vault}/${name}.md`;
                        await createFile(path);
                        await refreshTree(vault);
                        openFile(path);
                      }
                    }}
                  >
                    <Icon name="plus" size={16} />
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
              <div
                className="sidepanel-body"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const from = e.dataTransfer.getData("text/foxnote-path");
                  if (from) moveNode(from, vault);
                }}
              >
                {starred.length > 0 && (
                  <div className="starred-section">
                    <div className="starred-header">
                      <Icon name="pin" size={12} /> Preferiti
                    </div>
                    {starred.map((p) => (
                      <div
                        key={p}
                        className={"tree-row" + (activePath === p ? " active" : "")}
                        onClick={() => openFile(p)}
                      >
                        <span className="twisty" />
                        <span className="icon">
                          <Icon name="file" size={14} />
                        </span>
                        <span>{p.split("/").pop()!.replace(/\.md$/, "")}</span>
                      </div>
                    ))}
                  </div>
                )}
                <FileTree
                  nodes={tree}
                  activePath={activePath}
                  onOpen={openFile}
                  onContextMenu={(node, x, y) => setMenu({ node, x, y })}
                  onMove={moveNode}
                />
              </div>
            </>
          ) : side === "search" ? (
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
          ) : side === "outline" ? (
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
          ) : (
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
                        setSide("search");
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
          )}
        </div>

        {/* Sidebar resizer */}
        <div
          className="resizer-v"
          onMouseDown={(e) =>
            startDrag(e, "x", (v) => setSidebarW(Math.max(160, Math.min(500, v - 46))))
          }
        />

        {/* Main area */}
        <div className="main">
          {center === "graph" ? (
            <>
              <div className="tabbar">
                <div className="tab active">
                  <Icon name="graph" size={14} /> Graph view
                </div>
              </div>
              <div className="editor-host">
                <div className="graph-host" style={{ position: "relative" }}>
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
                        buildLocalGraph();
                      }}
                    >
                      Locale
                    </button>
                  </div>
                  <GraphView
                    nodes={graph.nodes}
                    links={graph.links}
                    dark={dark}
                    onOpen={openFile}
                  />
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="tabbar">
                <button
                  className="navbtn"
                  disabled={histIdxRef.current <= 0}
                  title="Indietro"
                  onClick={navBack}
                >
                  <Icon name="arrowLeft" size={15} />
                </button>
                <button
                  className="navbtn"
                  disabled={histIdxRef.current >= historyRef.current.length - 1}
                  title="Avanti"
                  onClick={navForward}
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
                        n.has(t.path) ? n.delete(t.path) : n.add(t.path);
                        return n;
                      })
                    }
                    title="Doppio click per fissare/sfissare"
                  >
                    {t.dirty && <span className="dirty">●</span>}
                    <span>{t.name}</span>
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
                    <button
                      className={mode === "live" ? "active" : ""}
                      onClick={() => setMode("live")}
                    >
                      <Icon name="sparkles" size={14} /> Live
                    </button>
                    <button
                      className={mode === "source" ? "active" : ""}
                      onClick={() => setMode("source")}
                    >
                      <Icon name="pen" size={14} /> Sorgente
                    </button>
                    <button
                      className={mode === "split" ? "active" : ""}
                      onClick={() => setMode("split")}
                    >
                      <Icon name="split" size={14} /> Split
                    </button>
                    <button
                      className={mode === "preview" ? "active" : ""}
                      onClick={() => setMode("preview")}
                    >
                      <Icon name="eye" size={14} /> Anteprima
                    </button>
                    <span className="spacer" />
                    <button
                      onClick={openInRightPane}
                      title="Apri la nota in un riquadro a lato"
                    >
                      <Icon name="split" size={14} /> A lato
                    </button>
                    <button onClick={() => exportNote("html")} title="Esporta HTML">
                      ⤓ HTML
                    </button>
                    <button onClick={() => exportNote("pdf")} title="Esporta PDF (stampa)">
                      ⤓ PDF
                    </button>
                    <button onClick={() => saveTab()} title="Salva (⌘S)">
                      <Icon name="save" size={14} /> Salva
                    </button>
                  </div>
                  <div className="editor-host">
                    {mode !== "preview" && (
                      <div className="editor-pane">
                        <Editor
                          key={activeTab.path}
                          path={activeTab.path}
                          content={activeTab.content}
                          dark={dark}
                          live={mode === "live"}
                          getNoteNames={() => mdFiles.map(([n]) => n)}
                          onChange={(v) => updateContent(activeTab.path, v)}
                          onSave={() => saveTab(activeTab.path)}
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
                            setSide("search");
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
                          getNoteNames={() => mdFiles.map(([n]) => n)}
                          onChange={(v) =>
                            setRightTab((r) => (r ? { ...r, content: v, dirty: true } : r))
                          }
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

          {showTerminal && (
            <>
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
            </>
          )}
        </div>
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
          onClose={() => setPalette(false)}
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
        />
      )}

      {/* Settings */}
      {showSettings && (
        <SettingsModal
          settings={settings}
          onSave={(s) => {
            setSettings(s);
            saveSettings(s);
          }}
          onClose={() => setShowSettings(false)}
        />
      )}

      {/* Context menu */}
      {menu && (
        <div
          style={{
            position: "fixed",
            left: menu.x,
            top: menu.y,
            background: "var(--bg-alt)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            padding: 4,
            zIndex: 1000,
            minWidth: 160,
            boxShadow: "0 6px 20px rgba(0,0,0,0.4)",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {([
            ["new-note", "plus", "Nuova nota"],
            ["new-folder", "folder", "Nuova cartella"],
            ["star", "pin", menu && starred.includes(menu.node.path) ? "Rimuovi preferito" : "Aggiungi preferito"],
            ["rename", "pen", "Rinomina"],
            ["delete", "trash", "Elimina"],
          ] as const).map(([action, icon, label]) => (
            <div
              key={action}
              className="tree-row"
              style={{ gap: 8 }}
              onClick={() => runMenuAction(action)}
            >
              <Icon name={icon} size={14} /> {label}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
