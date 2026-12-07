import { useEffect } from "react";

interface Options {
  recheck: () => void;
  open: boolean;
  /** Any modal or dialog is on screen: Escape belongs to it. */
  modalOpen: boolean;
  onCloseChat: () => void;
  onCloseSettings: () => void;
}

/** Glue between the fox chat and the app shell: Escape from anywhere, Settings close. */
export function useFoxShell({ recheck, open, modalOpen, onCloseChat, onCloseSettings }: Options) {
  useEffect(() => {
    if (!open || modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      // The editor's handled keys call preventDefault: leave those to it.
      if (e.key === "Escape" && !e.defaultPrevented) onCloseChat();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, modalOpen, onCloseChat]);

  const closeSettings = () => {
    onCloseSettings();
    // A model may have been downloaded meanwhile: clear the «no-model» banner.
    recheck();
  };
  return { closeSettings };
}
