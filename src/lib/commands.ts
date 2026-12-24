// The command palette array. Estratto da App.tsx: era di 80 righe inline,
// nascondendo il resto del componente. Qui è una factory che prende tutte le
// dipendenze come argomento, così resta testabile senza montare React.
import {
  gitPull,
  gitPush,
} from "./api";
import type { Command } from "../components/panels/CommandPalette";
import { ACTION_LABELS, type AiAction } from "./aiPrompts";

export interface CommandDeps {
  vault: string | null;
  workspaces: Record<string, string[]>;
  activeTab: { name: string } | null;
  createNoteRoot: () => Promise<void>;
  createFolder: (path: string) => Promise<void>;
  createCanvas: () => Promise<void>;
  openDailyNote: () => void;
  openGraph: () => void;
  setCenter: (v: "editor" | "graph" | "canvas" | "base" | "kanban" | "dashboard" | "repos") => void;
  openPanel: (id: "files" | "search" | "starred" | "outline" | "tags" | "calendar" | "git") => void;
  saveWorkspace: () => Promise<void>;
  loadWorkspace: (name: string) => Promise<void>;
  setShowTerminal: (updater: (v: boolean) => boolean) => void;
  toggleTheme: () => void;
  memorySaver: boolean;
  setMemorySaver: (v: boolean) => void;
  exportNote: (fmt: "html" | "pdf", activeTab: { name: string } | null) => Promise<void>;
  saveTab: () => void;
  setShowTrash: (v: boolean) => void;
  setShowSettings: (v: boolean) => void;
  openVault: () => Promise<void>;
  gitAutoCommit: () => Promise<void>;
  resetTabs: () => void;
  askInput: (title: string, initial?: string) => Promise<string | null>;
  refreshTree: (root: string) => Promise<void>;
  notify: (msg: string) => void;
  setGitRefresh: (updater: (n: number) => number) => void;
  openFox: () => void;
  runAiAction: (action: AiAction) => void;
  /** Splits the focused note's pane; false when there is no room. */
  splitActive: (dir: "right" | "below") => boolean;
}

export function buildCommands(deps: CommandDeps): Command[] {
  const {
    vault, workspaces, activeTab, createNoteRoot, createFolder, createCanvas,
    openDailyNote, openGraph, setCenter, openPanel, saveWorkspace, loadWorkspace,
    setShowTerminal, toggleTheme, memorySaver, setMemorySaver, exportNote, saveTab, setShowTrash,
    setShowSettings, openVault, gitAutoCommit, resetTabs, askInput,
    refreshTree, notify, setGitRefresh, openFox, runAiAction, splitActive,
  } = deps;
  const split = (dir: "right" | "below", where: string) => () => {
    if (!activeTab) return;
    if (!splitActive(dir)) return notify(`Non c'è spazio per dividere ${where}`);
    // From Grafo or Lavagna the new pane would stay out of sight.
    setCenter("editor");
  };

  return [
    { id: "new-note", label: "Nuova nota", hint: "⌘N", run: createNoteRoot },
    {
      id: "new-folder",
      label: "Nuova cartella",
      run: async () => {
        const name = await askInput("Nome della cartella:");
        if (name && vault) {
          try {
            await createFolder(`${vault}/${name.trim()}`);
            await refreshTree(vault);
          } catch (e) {
            notify(`Errore nella creazione della cartella: ${String(e)}`);
          }
        }
      },
    },
    { id: "new-canvas", label: "Nuova lavagna (Canvas)", run: createCanvas },
    { id: "daily", label: "Apri nota di oggi", run: openDailyNote },
    { id: "graph", label: "Apri Graph view", run: openGraph },
    { id: "base", label: "Apri vista Base", run: () => setCenter("base") },
    { id: "dashboard", label: "Apri dashboard", run: () => setCenter("dashboard") },
    { id: "repos", label: "Apri repository", run: () => setCenter("repos") },
    {
      id: "kanban",
      label: "Vista Kanban (dalla nota attiva)",
      run: () => activeTab && setCenter("kanban"),
    },
    { id: "calendar", label: "Apri il calendario", run: () => openPanel("calendar") },
    { id: "save-workspace", label: "Salva workspace", run: saveWorkspace },
    ...Object.keys(workspaces).map((name) => ({
      id: "ws-" + name,
      label: `Apri workspace: ${name}`,
      run: () => loadWorkspace(name),
    })),
    { id: "terminal", label: "Mostra/nascondi terminale", run: () => setShowTerminal((s) => !s) },
    { id: "theme", label: "Cambia tema chiaro/scuro", run: toggleTheme },
    {
      id: "memory-saver",
      label: `Risparmio memoria: ${memorySaver ? "disattiva" : "attiva"}`,
      run: () => setMemorySaver(!memorySaver),
    },
    { id: "export-html", label: "Esporta nota in HTML", run: () => exportNote("html", activeTab) },
    { id: "export-pdf", label: "Esporta nota in PDF", run: () => exportNote("pdf", activeTab) },
    { id: "save", label: "Salva la nota attiva", hint: "⌘S", run: () => saveTab() },
    { id: "split-right", label: "Dividi a destra", run: split("right", "a destra") },
    { id: "split-below", label: "Dividi sotto", run: split("below", "sotto") },
    { id: "trash", label: "Apri il cestino", run: () => setShowTrash(true) },
    { id: "settings", label: "Apri le impostazioni", run: () => setShowSettings(true) },
    { id: "vault", label: "Apri un altro vault", run: openVault },
    { id: "ai-chat", label: "IA: Apri chat", run: openFox },
    ...(Object.keys(ACTION_LABELS) as AiAction[]).map((action) => ({
      id: "ai-" + action,
      label: `IA: ${ACTION_LABELS[action]}`,
      run: () => runAiAction(action),
    })),
    { id: "git-panel", label: "Git: apri il pannello", run: () => openPanel("git") },
    {
      id: "git-commit",
      label: "Git: commit di tutte le modifiche",
      run: () => void gitAutoCommit(),
    },
    {
      id: "git-pull",
      label: "Git: pull",
      run: () =>
        vault &&
        gitPull(vault)
          .then(() => {
            notify("Pull eseguito");
            setGitRefresh((n) => n + 1);
          })
          .catch((e) => notify(String(e))),
    },
    {
      id: "git-push",
      label: "Git: push",
      run: () =>
        vault &&
        gitPush(vault)
          .then(() => {
            notify("Push eseguito");
            setGitRefresh((n) => n + 1);
          })
          .catch((e) => notify(String(e))),
    },
    {
      id: "vault-picker",
      label: "Cambia vault (schermata iniziale)",
      run: () => {
        resetTabs();
      },
    },
  ];
}
