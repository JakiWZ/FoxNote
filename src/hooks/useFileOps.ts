// File operations: daily note, canvas creation, templates, export, wikilink
// resolution, task toggling, drag-and-drop moves. Estratto da App.tsx per
// ridurre la responsabilità del componente radice.
import { useCallback } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  movePath,
} from "../lib/api";
import type { CanvasData } from "../components/views/Canvas";
import type { Tab } from "./useTabs";

export interface FileOpsDeps {
  vault: string | null;
  settings: { dailyFolder: string; templateFolder: string };
  noteMap: Map<string, string>;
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
    vault, settings, noteMap, tabs, setTabs, setActivePath,
    setCenter, setCanvasPath, setCanvasData, setMode, refreshTree, notify,
    askInput, readFile, writeFile, createFile, openFile,
  } = deps;

  const ensureExt = (name: string) =>
    `${name.trim().replace(/\.[^./\\]+$/, "")}.md`;

  // Open (creating if needed) the daily note for a given YYYY-MM-DD.
  const openDay = useCallback(async (date: string) => {
    if (!vault) return;
    const folder = settings.dailyFolder ? `${vault}/${settings.dailyFolder}` : vault;
    const path = `${folder}/${date}.md`;
    const existing = noteMap.get(date.toLowerCase());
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
  }, [vault, settings.dailyFolder, noteMap, createFile, writeFile, refreshTree, notify, openFile]);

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
    const found = noteMap.get(name.toLowerCase());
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
  }, [noteMap, vault, createFile, refreshTree, notify, openFile]);

  // Flip the Nth `- [ ]` / `- [x]` checkbox in the active note and save.
  const toggleTask = useCallback(async (path: string, index: number) => {
    const tab = tabs.find((t) => t.path === path);
    if (!tab) return;
    let n = -1;
    const next = tab.content.replace(/- \[( |x|X)\]/g, (m, mark) => {
      n++;
      if (n !== index) return m;
      return mark.trim() === "" ? "- [x]" : "- [ ]";
    });
    setTabs((ts) => ts.map((t) => (t.path === path ? { ...t, content: next } : t)));
    try {
      await writeFile(path, next);
      localStorage.removeItem(`foxnote.draft.${path}`);
    } catch (e) {
      notify(`Errore nel salvataggio: ${String(e)}`);
    }
  }, [tabs, setTabs, writeFile, notify]);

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
