import { useEffect, useRef } from "react";
import { aiUnload } from "../lib/api";
import type { Settings } from "../lib/settings";

/**
 * Frees the local model's memory when FoxNote is not in use: at once when the
 * window is minimized or the app hidden (cmd-H), after `aiBackgroundSeconds`
 * when another app takes the focus. Runs even with AI off: a model started by
 * «Prova» must be released too, and `aiUnload` is a no-op without an engine.
 * Idle time is handled by the engine itself.
 *
 * While `busy` (a fox reply is streaming) the focus countdown waits, so
 * switching app during a long reply does not cut it off; it starts when the
 * reply ends if the window is still in the background.
 */
export function useAiUnload({ aiBackgroundSeconds }: Settings, busy = false) {
  // Refs, so a busy change does not re-register the listeners and drop a running countdown.
  const busyRef = useRef(busy);
  const restart = useRef(() => {});

  useEffect(() => {
    let timer: number | undefined;
    let away = false;
    const unload = () => {
      clearTimeout(timer);
      aiUnload().catch(() => {});
    };
    const countdown = () => {
      clearTimeout(timer);
      if (away && !busyRef.current) timer = window.setTimeout(unload, aiBackgroundSeconds * 1000);
    };
    restart.current = countdown;
    const onBlur = () => {
      away = true;
      countdown();
    };
    const onFocus = () => {
      away = false;
      clearTimeout(timer);
    };
    const onVisibility = () => {
      if (document.hidden) unload();
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(timer);
      restart.current = () => {};
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [aiBackgroundSeconds]);

  useEffect(() => {
    busyRef.current = busy;
    restart.current();
  }, [busy]);
}
