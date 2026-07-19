// User settings, persisted to localStorage.
export interface Hotkeys {
  palette: string;
  save: string;
  terminal: string;
  daily: string;
  settings: string;
}

export interface Settings {
  dailyFolder: string; // relative to vault, "" = root
  templateFolder: string; // relative to vault
  accent: string; // accent colour (hex)
  hotkeys: Hotkeys;
}

export const DEFAULT_SETTINGS: Settings = {
  dailyFolder: "",
  templateFolder: "templates",
  accent: "#e07b39",
  hotkeys: {
    palette: "mod+p",
    save: "mod+s",
    terminal: "mod+`",
    daily: "mod+shift+d",
    settings: "mod+,",
  },
};

const LS_KEY = "foxnote.settings";

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      hotkeys: { ...DEFAULT_SETTINGS.hotkeys, ...(parsed.hotkeys || {}) },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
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
