// File operations: daily note, canvas creation, templates, export, wikilink
// resolution, task toggling, drag-and-drop moves. Estratto da App.tsx per
// ridurre la responsabilità del componente radice.
import { useCallback, useRef } from "react";
import { flushSync } from "react-dom";
import { save } from "@tauri-apps/plugin-dialog";
import {
  exportHtml,
  movePath,
} from "../lib/api";
import type { CanvasData } from "../components/views/Canvas";
import type { Tab } from "./useTabs";
import { draftKey } from "./useTabs";
import { toggleTaskAt } from "../lib/tasks";

export interface FileOpsDeps {
  vault: string | null;
  settings: { dailyFolder: string; templateFolder: string };
  /** Resolve a [[link]]/note name to a concrete path, disambiguating same-name notes. */
  resolveNotePath: (name: string, fromPath: string | null) => string | undefined;
  activePath: string | null;
  tabs: Tab[];
  setTabs: (updater: (ts: Tab[]) => Tab[]) => void;
  /** Move the open tabs of a renamed/moved note or folder (see useTabs). */
  followPath: (from: string, to: string | null) => void;
  setMode: (m: "live" | "source" | "preview" | "split") => void;
  refreshTree: (root: string) => Promise<void>;
  notify: (msg: string) => void;
  askInput: (title: string, initial?: string) => Promise<string | null>;
  readFile: (path: string) => Promise<string>;
  writeFile: (path: string, content: string, expected?: string[]) => Promise<void>;
  createFile: (path: string) => Promise<void>;
  openFile: (path: string) => Promise<void> | void;
  /** In the group beside the focused one (see usePanes.openToRight). */
  openBeside: (path: string) => Promise<void> | void;
  /** Writes the edited notes at or under `path`. */
  saveUnder: (path: string) => Promise<number>;
  /** True when another program changed the open note's file. */
  changedOutside: (path: string) => Promise<boolean>;
}

export function useFileOps(deps: FileOpsDeps) {
  const {
    vault, settings, resolveNotePath, activePath, setTabs, followPath,
    setMode, refreshTree, notify,
    askInput, readFile, writeFile, createFile, openFile, openBeside, saveUnder,
    changedOutside,
  } = deps;

  const ensureExt = (name: string) =>
    `${name.trim().replace(/\.md$/i, "")}.md`;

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
    openDay(new Date().toLocaleDateString("sv-SE")), [openDay]);

  // Persist the current canvas to its .canvas file (JSON Canvas format).
  const saveCanvas = useCallback(async (data: CanvasData, canvasPath: string | null) => {
    if (!canvasPath) return true;
    try {
      await writeFile(canvasPath, JSON.stringify(data, null, 2));
      return true;
    } catch (e) {
      notify(`Errore nel salvataggio della lavagna: ${String(e)}`);
      return false;
    }
  }, [writeFile, notify]);

  // Create a new empty .canvas board in the vault root and open it.
  const createCanvas = useCallback(async () => {
    if (!vault) return;
    const name = await askInput("Nome della lavagna:");
    if (!name) return;
    const path = `${vault}/${name.trim().replace(/\.canvas$/, "")}.canvas`;
    try {
      await createFile(path); // refuses a taken name: a plain write would empty that board
      await writeFile(path, JSON.stringify({ nodes: [], edges: [] }, null, 2));
      await refreshTree(vault);
      openFile(path);
    } catch (e) {
      notify(`Errore nella creazione della lavagna: ${String(e)}`);
    }
  }, [vault, askInput, createFile, writeFile, refreshTree, notify, openFile]);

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
    let tpl: string;
    try {
      tpl = await readFile(templatePath);
    } catch (e) {
      notify(`Errore nella lettura del modello: ${String(e)}`);
      return;
    }
    const today = new Date().toLocaleDateString("sv-SE"); // AAAA-MM-GG, local day
    const file = ensureExt(name);
    const content = tpl
      .replace(/\{\{date\}\}/g, today)
      .replace(/\{\{title\}\}/g, () => file.slice(0, -".md".length)); // a function: `$&` in a name is text
    const path = `${vault}/${file}`;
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
    const title = document.createElement("title");
    title.textContent = activeTab.name; // escapes `&` and `<` in the note name
    const doc = `<!doctype html><html><head><meta charset="utf-8">${title.outerHTML}<style>body{font-family:-apple-system,sans-serif;max-width:820px;margin:40px auto;padding:0 24px;line-height:1.7;color:#222}pre{background:#f4f4f4;padding:14px;border-radius:8px;overflow-x:auto}code{font-family:monospace}blockquote{border-left:3px solid #e07b39;padding-left:14px;color:#666}img{max-width:100%}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:6px 10px}</style></head><body>${inner}</body></html>`;
    const path = await save({
      defaultPath: `${activeTab.name}.html`,
      filters: [{ name: "HTML", extensions: ["html"] }],
    });
    if (path) {
      try {
        await exportHtml(path, doc);
      } catch (e) {
        notify(`Errore nell'esportazione: ${String(e)}`);
      }
    }
  }, [setMode, notify]);

  // Resolve a [[wikilink]]: open existing note or create it in the vault root.
  const openWiki = useCallback(async (name: string, beside = false) => {
    const open = beside ? openBeside : openFile;
    const found = resolveNotePath(name, activePath);
    if (found) {
      open(found);
    } else if (vault) {
      const path = `${vault}/${ensureExt(name)}`;
      try {
        await createFile(path);
        await refreshTree(vault);
        open(path);
      } catch (e) {
        notify(`Errore nella creazione della nota: ${String(e)}`);
      }
    }
  }, [resolveNotePath, activePath, vault, createFile, refreshTree, notify, openFile, openBeside]);

  // Flip the Nth `- [ ]` / `- [x]` checkbox in the active note and save.
  const toggleTask = useCallback(async (path: string, index: number) => {
    // Compute the next content inside the setTabs updater so it always acts
    // on the latest state, not a `tabs` closure that can go stale when two
    // toggles (or a toggle and an autosave) race each other. (Bug fix.)
    let next: string | null = null;
    let recovered = false;
    let known: string[] = [];
    // flushSync: React may defer an updater to the next render (it does when
    // other updates are pending, e.g. a keystroke in the same batch). Then
    // `next` was still null here and nothing reached the disk.
    flushSync(() =>
      setTabs((ts) =>
        ts.map((t) => {
          if (t.path !== path) return t;
          const content = toggleTaskAt(t.content, index);
          if (content === null) return t;
          known = [t.saved, t.content].filter((c): c is string => c !== undefined);
          next = content;
          recovered = !!t.recovered;
          // Unsaved until the write succeeds. The CodeMirror editor is
          // reconciled by its external-content effect (Editor.tsx).
          return { ...t, content, dirty: true };
        })
      )
    );
    // A recovered note is never saved on its own.
    if (next === null || recovered) return;
    try {
      // Left unsaved: the watcher follows, and the user is asked which text wins.
      if (await changedOutside(path)) return;
      await writeFile(path, next, known);
    } catch (e) {
      notify(`Errore nel salvataggio: ${String(e)}`);
      return;
    }
    const written: string = next;
    setTabs((ts) =>
      ts.map((t) => (t.path === path ? { ...t, saved: written, dirty: t.content !== written } : t))
    );
    localStorage.removeItem(draftKey(path));
  }, [setTabs, writeFile, notify, changedOutside]);

  // Move a file/folder into another directory (drag & drop).
  const moveNode = useCallback(async (from: string, toDir: string) => {
    if (!vault) return;
    try {
      // An autosave firing during the move would recreate the old path.
      await saveUnder(from);
      followPath(from, await movePath(vault, from, toDir));
      await refreshTree(vault);
    } catch (e) {
      notify(`Errore: ${String(e)}`);
    }
  }, [vault, saveUnder, followPath, refreshTree, notify]);

  return {
    openDay, openDailyNote, saveCanvas, createCanvas, createNoteRoot,
    newFromTemplate, exportNote, openWiki, toggleTask, moveNode,
  };
}
