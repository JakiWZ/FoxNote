// File operations: daily note, canvas creation, templates, export, wikilink
// resolution, task toggling, drag-and-drop moves. Estratto da App.tsx per
// ridurre la responsabilità del componente radice.
import { useCallback, useRef } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  movePath,
} from "../lib/api";
import type { CanvasData } from "../components/views/Canvas";
import type { Tab } from "./useTabs";
import { draftKey } from "./useTabs";

export interface FileOpsDeps {
  vault: string | null;
  settings: { dailyFolder: string; templateFolder: string };
  /** Resolve a [[link]]/note name to a concrete path, disambiguating same-name notes. */
  resolveNotePath: (name: string, fromPath: string | null) => string | undefined;
  activePath: string | null;
  tabs: Tab[];
  setTabs: (updater: (ts: Tab[]) => Tab[]) => void;
  setActivePath: (updater: (p: string | null) => string | null) => void;
  setCenter: (v: "editor" | "graph" | "canvas" | "base" | "kanban") => void;
  setCanvasPath: (p: string | null) => void;
  setCanvasData: (d: CanvasData) => void;
  setMode: (m: "live" | "source" | "preview" | "split") => void;
  refreshTree: (root: string) => Promise<void>;
  notify: (msg: string) => void;
  askInput: (title: string, initial?: string) => Promise<string | null>;
  readFile: (path: string) => Promise<string>;
  writeFile: (path: string, content: string) => Promise<void>;
  createFile: (path: string) => Promise<void>;
  openFile: (path: string) => Promise<void> | void;
}

export function useFileOps(deps: FileOpsDeps) {
  const {
    vault, settings, resolveNotePath, activePath, setTabs, setActivePath,
    setCenter, setCanvasPath, setCanvasData, setMode, refreshTree, notify,
    askInput, readFile, writeFile, createFile, openFile,
  } = deps;

  const ensureExt = (name: string) =>
    `${name.trim().replace(/\.[^./\\]+$/, "")}.md`;

  // A double click must not create the same daily note twice: the second call waits for the first.
  const dayInflight = useRef<Map<string, Promise<void>>>(new Map());

  // Open (creating if needed) the daily note for a given YYYY-MM-DD.
  const openDay = useCallback(async (date: string) => {
    if (!vault) return;
    const folder = settings.dailyFolder ? `${vault}/${settings.dailyFolder}` : vault;
    const path = `${folder}/${date}.md`;
    const running = dayInflight.current.get(path);
    if (running) return running;
    const promise = (async () => {
      const existing = resolveNotePath(date, activePath);
      if (!existing) {
        try {
          await createFile(path);
          await writeFile(path, `# ${date}\n\n`);
          await refreshTree(vault);
        } catch (e) {
          notify(`Errore nella creazione della nota giornaliera: ${String(e)}`);
          return;
        }
      }
      openFile(existing ?? path);
    })();
    dayInflight.current.set(path, promise);
    try {
      await promise;
    } finally {
      dayInflight.current.delete(path);
    }
  }, [vault, settings.dailyFolder, resolveNotePath, activePath, createFile, writeFile, refreshTree, notify, openFile]);

  const openDailyNote = useCallback(() =>
    openDay(new Date().toISOString().slice(0, 10)), [openDay]);

  // Persist the current canvas to its .canvas file (JSON Canvas format).
  const saveCanvas = useCallback(async (data: CanvasData, canvasPath: string | null) => {
    if (!canvasPath) return;
    try {
      await writeFile(canvasPath, JSON.stringify(data, null, 2));
    } catch (e) {
      notify(`Errore nel salvataggio della lavagna: ${String(e)}`);
    }
  }, [writeFile, notify]);

  // Create a new empty .canvas board in the vault root and open it.
  const createCanvas = useCallback(async () => {
    if (!vault) return;
    const name = await askInput("Nome della lavagna:");
    if (!name) return;
    const path = `${vault}/${name.trim().replace(/\.canvas$/, "")}.canvas`;
    try {
      await writeFile(path, JSON.stringify({ nodes: [], edges: [] }, null, 2));
      await refreshTree(vault);
      openFile(path);
    } catch (e) {
      notify(`Errore nella creazione della lavagna: ${String(e)}`);
    }
  }, [vault, askInput, writeFile, refreshTree, notify, openFile]);

  // Create a new note in the vault root (used by the command palette).
  const createNoteRoot = useCallback(async () => {
    if (!vault) return;
    const name = await askInput("Nome della nuova nota:");
    if (!name) return;
    const path = `${vault}/${ensureExt(name)}`;
    try {
      await createFile(path);
      await refreshTree(vault);
      openFile(path);
    } catch (e) {
      notify(`Errore nella creazione della nota: ${String(e)}`);
    }
  }, [vault, askInput, createFile, refreshTree, notify, openFile]);

  // Create a new note from a template, substituting {{date}} and {{title}}.
  const newFromTemplate = useCallback(async (templatePath: string) => {
    if (!vault) return;
    const name = await askInput("Nome della nuova nota:");
    if (!name) return;
    const tpl = await readFile(templatePath);
    const today = new Date().toISOString().slice(0, 10);
    const content = tpl.replace(/\{\{date\}\}/g, today).replace(/\{\{title\}\}/g, name);
    const path = `${vault}/${name}.md`;
    try {
      await createFile(path);
      await writeFile(path, content);
      await refreshTree(vault);
      openFile(path);
    } catch (e) {
      notify(`Errore nella creazione della nota: ${String(e)}`);
    }
  }, [vault, askInput, readFile, createFile, writeFile, refreshTree, notify, openFile]);

  // Export the active note. HTML writes a standalone file; PDF uses print.
  const exportNote = useCallback(async (
    fmt: "html" | "pdf",
    activeTab: { name: string } | null
  ) => {
    if (!activeTab) return;
    setMode("preview");
    // Bug fix: the previous fixed 250 ms wait raced the lazy Preview chunk
    // download + marked/DOMPurify/Mermaid render — on first use or a slow
    // machine the export body came out empty. Poll for the rendered preview
    // instead, with a generous fallback so we never hang forever.
    const started = Date.now();
    await new Promise<void>((resolve) => {
      const tick = () => {
        const el = document.querySelector(".preview");
        if (el && el.innerHTML.trim().length > 0) return resolve();
        if (Date.now() - started > 4000) return resolve();
        window.setTimeout(tick, 40);
      };
      tick();
    });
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
    if (path) {
      try {
        await writeFile(path as string, doc);
      } catch (e) {
        notify(`Errore nell'esportazione: ${String(e)}`);
      }
    }
  }, [setMode, writeFile, notify]);

  // Resolve a [[wikilink]]: open existing note or create it in the vault root.
  const openWiki = useCallback(async (name: string) => {
    const found = resolveNotePath(name, activePath);
    if (found) {
      openFile(found);
    } else if (vault) {
      const path = `${vault}/${name}.md`;
      try {
        await createFile(path);
        await refreshTree(vault);
        openFile(path);
      } catch (e) {
        notify(`Errore nella creazione della nota: ${String(e)}`);
      }
    }
  }, [resolveNotePath, activePath, vault, createFile, refreshTree, notify, openFile]);

  // Flip the Nth `- [ ]` / `- [x]` checkbox in the active note and save.
  const toggleTask = useCallback(async (path: string, index: number) => {
    // Compute the next content inside the setTabs updater so it always acts
    // on the latest state, not a `tabs` closure that can go stale when two
    // toggles (or a toggle and an autosave) race each other. (Bug fix.)
    let next: string | null = null;
    setTabs((ts) =>
      ts.map((t) => {
        if (t.path !== path) return t;
        let n = -1;
        const content = t.content.replace(/- \[( |x|X)\]/g, (m, mark) => {
          n++;
          if (n !== index) return m;
          return mark.trim() === "" ? "- [x]" : "- [ ]";
        });
        next = content;
        // We persist immediately, so clear dirty. The CodeMirror editor is
        // reconciled by its external-content effect (Editor.tsx) on the new
        // `content` prop.
        return { ...t, content, dirty: false };
      })
    );
    if (next === null) return;
    try {
      await writeFile(path, next);
      localStorage.removeItem(draftKey(path));
    } catch (e) {
      notify(`Errore nel salvataggio: ${String(e)}`);
    }
  }, [setTabs, writeFile, notify]);

  // Move a file/folder into another directory (drag & drop).
  const moveNode = useCallback(async (from: string, toDir: string) => {
    if (!vault) return;
    try {
      const newPath = await movePath(vault, from, toDir);
      setTabs((ts) => ts.map((t) => (t.path === from ? { ...t, path: newPath } : t)));
      setActivePath((p) => (p === from ? newPath : p));
      await refreshTree(vault);
    } catch (e) {
      notify(`Errore: ${String(e)}`);
    }
  }, [vault, setTabs, setActivePath, refreshTree, notify]);

  // Open the canvas view for a .canvas file.
  const openCanvasFile = useCallback(async (path: string) => {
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
  }, [readFile, setCanvasPath, setCanvasData, setCenter]);

  return {
    openDay, openDailyNote, saveCanvas, createCanvas, createNoteRoot,
    newFromTemplate, exportNote, openWiki, toggleTask, moveNode, openCanvasFile,
  };
}
