// Tell where a module just switched on lives, and flash its bar button once.
// Compares settings between renders, so Settings, presets, palette and fox tools all count.
import { useEffect, useRef, useState } from "react";
import { newlyOn, type ModuleId } from "../lib/modules";
import { unhideSwitchedOn } from "../lib/sidebar";

export function useModuleSwitchOn(
  modules: ModuleId[] | null,
  featuresOff: string[],
  /** Read live, so a save made in the same render is not undone. */
  getHidden: () => string[],
  saveHidden: (hidden: string[]) => void,
  notify: (msg: string) => void,
): string | null {
  const prevRef = useRef({ modules, off: featuresOff });
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const frame = useRef(0);
  // Callbacks change identity every render in App; read the latest from a ref.
  const cbRef = useRef({ getHidden, saveHidden, notify });
  cbRef.current = { getHidden, saveHidden, notify };

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = { modules, off: featuresOff };
    const on = newlyOn(prev.modules, prev.off, modules, featuresOff);
    if (on.length === 0) return;
    const { getHidden, saveHidden, notify } = cbRef.current;
    const hidden = getHidden();
    const shown = unhideSwitchedOn(hidden, prev.modules, prev.off, modules, featuresOff);
    if (shown.length !== hidden.length) saveHidden(shown);
    notify(on.map((o) => o.message).join(" · "));
    const key = on.find((o) => o.key)?.key;
    if (!key) return;
    clearTimeout(timer.current);
    cancelAnimationFrame(frame.current);
    // Drop to null first so the same key replays its animation.
    setFlashKey(null);
    frame.current = requestAnimationFrame(() => setFlashKey(key));
    timer.current = setTimeout(() => setFlashKey(null), 1500);
  }, [modules, featuresOff]);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      cancelAnimationFrame(frame.current);
    },
    [],
  );
  return flashKey;
}
