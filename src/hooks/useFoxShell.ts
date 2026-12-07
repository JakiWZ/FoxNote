import { useCallback, useEffect, useRef } from "react";

interface Options {
  recheck: () => void;
  open: boolean;
  onCloseChat: () => void;
  onCloseSettings: () => void;
}

/** Glue between the fox chat and the app shell: Escape from the editor, Settings close. */
export function useFoxShell({ recheck, open, onCloseChat, onCloseSettings }: Options) {
  // Read through a ref so the window listener is added once and never re-subscribes mid-event.
  const live = useRef({ open, onCloseChat });
  live.current = { open, onCloseChat };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || !live.current.open) return;
      // Only from the page or the note editor: any overlay, dialog, menu or terminal owns its Escape.
      const t = e.target;
      if (t === document.body || (t instanceof Element && t.closest(".cm-editor"))) live.current.onCloseChat();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return {
    closeSettings: useCallback(() => {
      onCloseSettings();
      // A model may have been downloaded meanwhile: clear the «no-model» banner.
      recheck();
    }, [onCloseSettings, recheck]),
  };
}
