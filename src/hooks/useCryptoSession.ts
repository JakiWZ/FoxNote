// Crypto session: tracks whether the vault's encryption needs to be unlocked
// and runs the inactivity auto-lock. Locking is a security feature: the
// master key is wiped from memory, so a laptop left open is not the same as
// a decrypted vault.
//
// The list of which notes are encrypted is NOT tracked here anymore: it
// duplicates `useVaultTree`, and the two could briefly disagree right after a
// note was encrypted (bug fix / dead-code removal). App.tsx reads the
// authoritative `encrypted` Set from useVaultTree and passes it down.
import { useEffect, useRef, useState } from "react";
import { cryptoLock, cryptoStatus } from "../lib/api";

export function useCryptoSession(
  vault: string | null,
  autoLockMinutes: number,
  autoLockOnBlur: boolean,
  notify: (msg: string) => void,
  /** Runs while the key is still there: save and close the decrypted notes. */
  beforeLock: () => Promise<void> = async () => {}
) {
  const [needsUnlock, setNeedsUnlock] = useState(false);
  // Read when a timer fires; App passes a fresh function on every render.
  const beforeLockRef = useRef(beforeLock);
  beforeLockRef.current = beforeLock;

  // Auto-lock: after N minutes without activity the master key is dropped.
  // Without this, encryption protects a powered-off disk but not a laptop
  // left open, which is the more common case.
  //
  // Bug fix: this effect used to depend on a "treeRefreshKey" passed in, so
  // any disk change (watcher event, autosave write, a scheduled git commit, a
  // sync tool) rearmed the timer and the master key effectively never timed
  // out. Filesystem activity is not user activity — only real input is. The
  // listeners below already rearm on keydown/mousedown/wheel/touchstart,
  // which is the correct signal.
  useEffect(() => {
    if (!vault || autoLockMinutes <= 0 || needsUnlock) return;
    let timer: number | undefined;
    const rearm = () => {
      clearTimeout(timer);
      timer = window.setTimeout(async () => {
        // Only lock if there is actually something to lock: otherwise the
        // unlock screen would pop up on vaults without encryption.
        const stato = await cryptoStatus(vault).catch(() => null);
        if (!stato?.has_keyfile || !stato.unlocked) return;
        await beforeLockRef.current().catch(() => {});
        await cryptoLock().catch(() => {});
        setNeedsUnlock(true);
        notify("Vault bloccato per inattività.");
      }, autoLockMinutes * 60_000);
    };
    const eventi = ["keydown", "mousedown", "wheel", "touchstart"] as const;
    eventi.forEach((e) => window.addEventListener(e, rearm, { passive: true }));
    rearm();
    return () => {
      clearTimeout(timer);
      eventi.forEach((e) => window.removeEventListener(e, rearm));
    };
  }, [vault, autoLockMinutes, needsUnlock, notify]);

  // Auto-lock on blur: if the window loses focus (cmd-tab, click on another
  // app, screen lock), drop the master key immediately. More cautious than the
  // inactivity timer: covers the "I left the desk" case without waiting.
  useEffect(() => {
    if (!vault || !autoLockOnBlur || needsUnlock) return;
    let timer: number | undefined;
    const onBlur = () => {
      // Defer by 200 ms: a quick cmd-tab back should not lock the vault, and
      // some Mac spaces animations fire blur even when the window stays
      // focused in practice.
      clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const stato = await cryptoStatus(vault).catch(() => null);
        if (!stato?.has_keyfile || !stato.unlocked) return;
        await beforeLockRef.current().catch(() => {});
        await cryptoLock().catch(() => {});
        setNeedsUnlock(true);
        notify("Vault bloccato: la finestra non è più in primo piano.");
      }, 200);
    };
    const onFocus = () => clearTimeout(timer);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    };
  }, [vault, autoLockOnBlur, needsUnlock, notify]);

  return { needsUnlock, setNeedsUnlock };
}
