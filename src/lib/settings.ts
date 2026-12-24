// User settings, persisted to localStorage.
import { parseFeaturesOff, parseModules, type ModuleId } from "./modules";
import { parseBarHidden } from "./sidebar";

export interface Hotkeys {
  palette: string;
  save: string;
  terminal: string;
  daily: string;
  settings: string;
}

export type ThemeMode = "dark" | "light" | "auto";
export type EditorMode = "live" | "source" | "preview";

/** Fonts offered in settings. The first is bundled; the rest are system faces. */
export const FONT_CHOICES = [
  "JetBrains Mono",
  "ui-monospace",
  "-apple-system",
  "Georgia",
  "Helvetica Neue",
] as const;

export const ACCENT_PRESETS = [
  "#e07b39", // fox orange
  "#7c6cf0",
  "#3a9e6c",
  "#d15b7a",
  "#3d8bd4",
  "#c9a227",
] as const;

export interface Settings {
  dailyFolder: string; // relative to vault, "" = root
  templateFolder: string; // relative to vault
  accent: string; // accent colour (hex)
  theme: ThemeMode;
  uiFont: string;
  editorFont: string;
  uiFontSize: number; // px
  editorFontSize: number; // px
  lineHeight: number;
  maxLineWidth: number; // px, editor content column
  wrap: boolean;
  lineNumbers: boolean;
  /** Embeds (video, Gist, HTML) load only when the user presses «Carica». */
  memorySaver: boolean;
  defaultMode: EditorMode;
  /** Skip the startup vault picker and reopen the last vault directly. */
  autoOpenLastVault: boolean;
  // --- Git automation. All off by default: these write history and can send
  // data to a remote, so they must be an explicit choice.
  /** Commit every N minutes; 0 disables it. */
  gitAutoCommitMinutes: number;
  /** Commit after the note has been idle for `gitIdleSeconds`. */
  gitCommitOnIdle: boolean;
  gitIdleSeconds: number;
  /** Push after every automatic commit. The only option that sends data out. */
  gitPushAfterCommit: boolean;
  /** Pull once when a vault is opened. */
  gitPullOnStartup: boolean;
  /** Message template for automatic commits; {date} is substituted. */
  gitCommitMessage: string;
  /**
   * Minuti di inattività dopo i quali il vault cifrato si richiude da solo;
   * 0 disattiva. Senza, la cifratura protegge il disco spento ma non il
   * portatile lasciato aperto: la master key resta in memoria a tempo indefinito.
   */
  autoLockMinutes: number;
  /**
   * Blocca il vault non appena la finestra perde il focus (lascio il laptop,
   * cambio app, cmd-tab). Più prudente del solo timer di inattività: copre
   * anche lo scenario "lascio la scrivenza senza toccare il mouse". Off di
   * default per non cambiare il comportamento a chi non lo vuole.
   */
  autoLockOnBlur: boolean;
  /** Folders searched for git repositories besides the usual ones (`~/` allowed). */
  repoFolders: string[];
  /** Frontmatter properties drawn as pies in the dashboard's «Vita» tile. */
  lifeProps: string[];
  /** The pies count notes changed in the last `lifeDays` days. */
  lifeDays: number;
  /** Optional modules switched on; null until the user picks them on first launch. */
  modules: ModuleId[] | null;
  /** Parts of switched-on modules turned off on their own (keys of FEATURES). */
  featuresOff: string[];
  barHidden: string[];
  barLabels: boolean;
  /** Mode switch and formatting buttons above each note. */
  paneToolbar: boolean;
  // --- Local AI through the bundled engine. Off by default: it needs a model download.
  aiEnabled: boolean;
  /** Show the floating fox that opens the AI chat. */
  aiShowFox: boolean;
  /** Chat model of the fox (chat, selection commands, «Prova»); actions keep the agent model. */
  aiChatModel: "fast" | "light";
  /** The engine frees the model after this many idle minutes. */
  aiIdleMinutes: number;
  /** Free the model after the app has been in the background this long. */
  aiBackgroundSeconds: number;
  hotkeys: Hotkeys;
}

export const DEFAULT_SETTINGS: Settings = {
  dailyFolder: "",
  templateFolder: "templates",
  accent: "#e07b39",
  theme: "dark",
  uiFont: "JetBrains Mono",
  editorFont: "JetBrains Mono",
  uiFontSize: 14,
  editorFontSize: 15,
  lineHeight: 1.7,
  maxLineWidth: 900,
  wrap: true,
  lineNumbers: false,
  memorySaver: false,
  defaultMode: "live",
  autoOpenLastVault: false,
  gitAutoCommitMinutes: 0,
  gitCommitOnIdle: false,
  gitIdleSeconds: 120,
  gitPushAfterCommit: false,
  gitPullOnStartup: false,
  gitCommitMessage: "vault backup: {date}",
  autoLockMinutes: 15,
  autoLockOnBlur: false,
  repoFolders: [],
  lifeProps: ["umore", "abitudini"],
  lifeDays: 30,
  modules: null,
  featuresOff: [],
  barHidden: [],
  barLabels: true,
  paneToolbar: true,
  aiEnabled: false,
  aiShowFox: true,
  aiChatModel: "fast",
  aiIdleMinutes: 2,
  aiBackgroundSeconds: 60,
  hotkeys: {
    palette: "mod+p",
    save: "mod+s",
    terminal: "mod+`",
    daily: "mod+shift+d",
    settings: "mod+,",
  },
};

/** Quote font names that need it, and always keep a monospace fallback. */
export function fontStack(name: string): string {
  const quoted = /^[\w-]+$/.test(name) ? name : `"${name}"`;
  return `${quoted}, ui-monospace, "SF Mono", Menlo, monospace`;
}

const LS_KEY = "foxnote.settings";

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(LS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    const merged: Settings = {
      ...DEFAULT_SETTINGS,
      ...parsed,
      hotkeys: { ...DEFAULT_SETTINGS.hotkeys, ...(parsed.hotkeys || {}) },
    };
    // Theme used to live under its own key; adopt it so existing users keep
    // the look they had before the setting moved in here.
    if (parsed.theme === undefined) {
      const legacy = localStorage.getItem("foxnote.theme");
      if (legacy === "dark" || legacy === "light") merged.theme = legacy;
    }
    if (!Array.isArray(merged.repoFolders)) merged.repoFolders = [];
    if (!Array.isArray(merged.lifeProps))
      merged.lifeProps = DEFAULT_SETTINGS.lifeProps;
    // The first AI branch stored the chat model as `aiModel`.
    if (parsed.aiChatModel === undefined && parsed.aiModel === "light")
      merged.aiChatModel = "light";
    if (merged.aiChatModel !== "light") merged.aiChatModel = "fast";
    merged.lifeDays = parseDays(String(merged.lifeDays));
    merged.modules = parseModules(merged.modules);
    merged.featuresOff = parseFeaturesOff(merged.featuresOff);
    merged.barHidden = parseBarHidden(merged.barHidden);
    if (typeof merged.barLabels !== "boolean") merged.barLabels = true;
    if (typeof merged.paneToolbar !== "boolean") merged.paneToolbar = true;
    // Replaced by aiChatModel: do not carry it along or save it back.
    delete (merged as { aiModel?: unknown }).aiModel;
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** One folder per line, as typed or pasted: trimmed, without blanks or repeats. */
export function parseFolders(text: string): string[] {
  return [
    ...new Set(
      text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ];
}

/** A whole number of days between 1 and 3650; anything else gives the default 30. */
export function parseDays(text: string): number {
  const n = Number(text.trim());
  return Number.isInteger(n) && n >= 1 && n <= 3650 ? n : 30;
}

export function saveSettings(s: Settings) {
  localStorage.setItem(LS_KEY, JSON.stringify(s));
}

// Turn a keyboard event into a normalised hotkey string, e.g. "mod+shift+d".
export function eventToHotkey(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.metaKey || e.ctrlKey) parts.push("mod");
  if (e.altKey) parts.push("alt");
  if (e.shiftKey) parts.push("shift");
  const key = e.key.toLowerCase();
  if (!["control", "meta", "alt", "shift"].includes(key)) parts.push(key);
  return parts.join("+");
}

export function matchHotkey(e: KeyboardEvent, hotkey: string): boolean {
  return eventToHotkey(e) === hotkey;
}
