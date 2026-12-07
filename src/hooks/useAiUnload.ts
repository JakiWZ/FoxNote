import { useEffect } from "react";
import { aiUnload } from "../lib/api";
import type { Settings } from "../lib/settings";

/**
 * Frees the local model's memory when FoxNote is not in use: at once when the
 * window is minimized or the app hidden (cmd-H), after `aiBackgroundSeconds`
 * when another app takes the focus. Runs even with AI off: a model started by
 * «Prova» must be released too, and `aiUnload` is a no-op without an engine.
 * Idle time is handled by the engine itself.
 */
export function useAiUnload({ aiBackgroundSeconds }: Settings) {
  useEffect(() => {
    let timer: number | undefined;
    const unload = () => {
      clearTimeout(timer);
      aiUnload().catch(() => {});
    };
    const onBlur = () => {
      clearTimeout(timer);
      timer = window.setTimeout(unload, aiBackgroundSeconds * 1000);
    };
    const onFocus = () => clearTimeout(timer);
    const onVisibility = () => {
      if (document.hidden) unload();
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [aiBackgroundSeconds]);
}
