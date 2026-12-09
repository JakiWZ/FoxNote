// Window-wide shortcuts from the settings (save is handled by the editor).
import { useEffect, useRef } from "react";
import { matchHotkey, type Hotkeys } from "../lib/settings";

export interface HotkeyActions {
  /** mod+shift+p, fixed: the palette in command mode. */
  commands: () => void;
  palette: () => void;
  terminal: () => void;
  daily: () => void;
  settings: () => void;
}

export function useGlobalHotkeys(hotkeys: Hotkeys, actions: HotkeyActions) {
  // Read at key time: the listener lives as long as the hotkeys, while the
  // actions change with the vault (a captured daily action kept vault = null).
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const run = (action: () => void) => {
        e.preventDefault();
        action();
      };
      const a = actionsRef.current;
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "p") run(a.commands);
      else if (matchHotkey(e, hotkeys.palette)) run(a.palette);
      else if (matchHotkey(e, hotkeys.terminal)) run(a.terminal);
      else if (matchHotkey(e, hotkeys.daily)) run(a.daily);
      else if (matchHotkey(e, hotkeys.settings)) run(a.settings);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hotkeys]);
}
