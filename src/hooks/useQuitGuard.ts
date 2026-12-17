import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { quitApp } from "../lib/api";

// Quitting (Cmd+Q, closing the window) waits for this: the autosave may not
// have written the last typing yet, and encrypted notes keep no draft.
export function useQuitGuard(flushAll: () => Promise<number>) {
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    listen("quit-requested", async () => {
      await flushAll();
      await quitApp();
    }).then((u) => (gone ? u() : (off = u)));
    return () => {
      gone = true;
      off?.();
    };
  }, [flushAll]);
}
