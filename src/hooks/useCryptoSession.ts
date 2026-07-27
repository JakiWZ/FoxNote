// Crypto session: tracks whether the vault's encryption needs to be unlocked
// and runs the inactivity auto-lock. Locking is a security feature: the
// master key is wiped from memory, so a laptop left open is not the same as
// a decrypted vault.
import { useCallback, useEffect, useState } from "react";
import { cryptoLock, cryptoStatus, listEncryptedNotes } from "../lib/api";

export function useCryptoSession(
  vault: string | null,
  autoLockMinutes: number,
  autoLockOnBlur: boolean,
  notify: (msg: string) => void,
  /** Bumped by anything that should also reset the inactivity timer. */
  treeRefreshKey: number
) {
  const [needsUnlock, setNeedsUnlock] = useState(false);
  const [encrypted, setEncrypted] = useState<Set<string>>(new Set());

  // Read which notes carry a padlock in the tree. Does not require an unlocked
  // vault: the marker is the file header, not its content.
  useEffect(() => {
    if (!vault) return;
    let cancelled = false;
    listEncryptedNotes(vault)
      .then((paths) => {
        if (!cancelled) setEncrypted(new Set(paths));
      })
      .catch(() => {
        if (!cancelled) setEncrypted(new Set());
      });
    return () => {
      cancelled = true;
    };
  }, [vault, treeRefreshKey]);

  // Auto-lock: after N minutes without activity the master key is dropped.
  // Without this, encryption protects a powered-off disk but not a laptop
  // left open, which is the more common case.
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
  }, [vault, autoLockMinutes, needsUnlock, notify, treeRefreshKey]);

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

  const refreshEncrypted = useCallback(async (root: string) => {
    try {
      setEncrypted(new Set(await listEncryptedNotes(root)));
    } catch {
      /* ignore */
    }
  }, []);

  return { needsUnlock, setNeedsUnlock, encrypted, refreshEncrypted };
}
