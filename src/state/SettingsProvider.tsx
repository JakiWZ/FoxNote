// Settings context: owns the persisted Settings object, the resolved
// dark/light mode, and the side effects that push settings into CSS
// variables on :root. Reads from localStorage on first load.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  fontStack,
  loadSettings,
  saveSettings,
  type Settings,
} from "../lib/settings";

interface SettingsCtx {
  settings: Settings;
  setSettings: (s: Settings) => void;
  dark: boolean;
  toggleTheme: () => void;
}

const Ctx = createContext<SettingsCtx | null>(null);

export function useSettings() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSettings must be used inside <SettingsProvider>");
  return v;
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettingsState] = useState<Settings>(() => loadSettings());
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches
  );

  const setSettings = useCallback((next: Settings) => {
    setSettingsState(next);
    saveSettings(next);
  }, []);

  const dark = settings.theme === "auto" ? systemDark : settings.theme === "dark";

  const toggleTheme = useCallback(() => {
    setSettingsState((s) => {
      // Resolve against the *effective* theme, not the stored one: a user
      // following the OS preference flips to light, not to "dark" the string.
      const effectiveDark = s.theme === "auto" ? systemDark : s.theme === "dark";
      const next: Settings = {
        ...s,
        theme: effectiveDark ? "light" : "dark",
      };
      saveSettings(next);
      return next;
    });
  }, [systemDark]);

  // Track the OS colour-scheme preference so "auto" actually follows it.
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  }, [dark]);

  // Push typography, accent and editor geometry into CSS variables.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--accent", settings.accent);
    const hex = settings.accent.replace("#", "");
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    root.style.setProperty("--accent-soft", `rgba(${r}, ${g}, ${b}, 0.15)`);
    root.style.setProperty("--font-ui", fontStack(settings.uiFont));
    root.style.setProperty("--font-editor", fontStack(settings.editorFont));
    root.style.setProperty("--font-size-ui", `${settings.uiFontSize}px`);
    root.style.setProperty("--font-size-editor", `${settings.editorFontSize}px`);
    root.style.setProperty("--line-height-editor", String(settings.lineHeight));
    root.style.setProperty("--editor-max-width", `${settings.maxLineWidth}px`);
  }, [settings]);

  return (
    <Ctx.Provider value={{ settings, setSettings, dark, toggleTheme }}>
      {children}
    </Ctx.Provider>
  );
}
