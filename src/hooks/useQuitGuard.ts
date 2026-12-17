import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { holdQuit, quitApp } from "../lib/api";

const SAVE_LIMIT_MS = 10_000;

// Quitting (Cmd+Q, closing the window) waits for this: the autosave may not
// have written the last typing yet, and encrypted notes keep no draft.
// `flushAll` returns how many notes and boards are still unsaved.
export function useQuitGuard(
  flushAll: () => Promise<number>,
  askConfirm: (title: string, message?: string, options?: { destructive?: boolean }) => Promise<boolean>
) {
  // The listener is registered once: a re-registration would leave a gap.
  const latest = useRef({ flushAll, askConfirm });
  latest.current = { flushAll, askConfirm };
  const busy = useRef(false);

  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    listen("quit-requested", async () => {
      // Stops the backend's forced exit, which is only for a frozen window.
      await holdQuit();
      if (busy.current) return;
      busy.current = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // null: the save failed or never ended.
        const unsaved = await Promise.race([
          latest.current.flushAll().catch(() => null),
          new Promise<null>((resolve) => (timer = setTimeout(resolve, SAVE_LIMIT_MS, null))),
        ]);
        const leave =
          unsaved === 0 ||
          (await latest.current.askConfirm(
            "Uscire senza salvare?",
            "Alcune modifiche non sono state salvate e andranno perse.",
            { destructive: true }
          ));
        if (leave) await quitApp();
      } finally {
        clearTimeout(timer);
        busy.current = false;
      }
    }).then((u) => (gone ? u() : (off = u)));
    return () => {
      gone = true;
      off?.();
    };
  }, []);
}
