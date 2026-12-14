// useVaultTabs: salva su localStorage i tab aperti per ogni vault, e li
// ripristina quando l'utente ci torna (dopo cambio vault, Cmd+R, o click su
// Home + riapertura). Solo i path vengono salvati: il contenuto si rilegge
// dal vault al ritorno, così se la nota è cambiata fuori da FoxNote non si
// vede testo vecchio.
import { useCallback, useEffect, useRef } from "react";
import type { Tab } from "./useTabs";
import { insideVault } from "../lib/vaults";

const PREFIX = "foxnote.tabs.";

interface StoredTabs {
  paths: string[];
  active: string | null;
}

/** Restituisce i path salvati per `vault` e quale fosse il tab attivo, o [] se mai aperto. */
export function loadVaultTabs(vault: string): StoredTabs {
  try {
    const raw = localStorage.getItem(PREFIX + vault);
    if (!raw) return { paths: [], active: null };
    const parsed = JSON.parse(raw);
    // Formato legacy: solo l'array di path, senza attivo salvato.
    if (Array.isArray(parsed)) {
      const paths = parsed.filter((p) => typeof p === "string");
      return { paths, active: paths[paths.length - 1] ?? null };
    }
    if (parsed && Array.isArray(parsed.paths)) {
      const paths = parsed.paths.filter((p: unknown) => typeof p === "string");
      const active = typeof parsed.active === "string" ? parsed.active : null;
      return { paths, active };
    }
    return { paths: [], active: null };
  } catch {
    return { paths: [], active: null };
  }
}

export function saveVaultTabs(vault: string, paths: string[], active: string | null): void {
  try {
    localStorage.setItem(PREFIX + vault, JSON.stringify({ paths, active }));
  } catch {
    /* best-effort */
  }
}

export function clearVaultTabs(vault: string): void {
  try {
    localStorage.removeItem(PREFIX + vault);
  } catch {
    /* best-effort */
  }
}

/**
 * Hook che gestisce save e restore dei tab per-vault.
 *
 * - `saveBeforeLeave()` va chiamato PRIMA di cambiare vault o tornare al menu:
 *   salva i path dei tab correnti (e quale fosse attivo) nel localStorage del
 *   vault che sta per essere lasciato.
 * - L'useEffect ripristina i tab quando `vault` diventa non-null: apre i path
 *   salvati in sequenza e poi riattiva esplicitamente quello che l'utente
 *   aveva a fuoco.
 *
 * Il restore è one-shot per cambio vault: una volta ripristinati, i tab
 * vivono di vita loro e un nuovo salvataggio avverrà solo al prossimo leave.
 */
export function useVaultTabs(
  vault: string | null,
  tabs: Tab[],
  activePath: string | null,
  /** May report "error" or "needs-unlock" when the note could not be opened. */
  openFile: (path: string) => unknown,
  setActivePath: (path: string) => void,
  /** Brings back the vault's split layout instead; false when there is none. */
  restoreLayout?: (vault: string) => Promise<boolean>
) {
  const restoreRef = useRef(restoreLayout);
  restoreRef.current = restoreLayout;
  // Traccia l'ultimo vault per cui abbiamo fatto restore, così non reidratiamo
  // i tab a ogni render.
  const lastRestoredRef = useRef<string | null>(null);
  // The vault whose saved tabs are back on screen: until then, storing the
  // (still empty) list would wipe the one being restored.
  const liveRef = useRef<string | null>(null);

  // Salva i path dei tab del vault corrente. Va chiamato esplicitamente prima
  // di lasciare il vault (cambio via switcher, Home, chiusura app…).
  const saveBeforeLeave = useCallback(() => {
    if (!vault) return;
    saveVaultTabs(vault, tabs.map((t) => t.path), activePath);
  }, [vault, tabs, activePath]);

  // Restore: quando si entra in un vault (nuovo o di ritorno), apre i tab
  // che aveva quando l'abbiamo lasciato.
  useEffect(() => {
    if (!vault) {
      lastRestoredRef.current = null;
      return;
    }
    if (lastRestoredRef.current === vault) return;
    lastRestoredRef.current = vault;
    liveRef.current = null;
    const { paths, active } = loadVaultTabs(vault);
    const restoreLayout = restoreRef.current;
    // Se non c'è nulla di salvato, non facciamo nulla: l'utente parte da
    // una sessione pulita. Se c'è, riapriamo gli stessi path.
    if (paths.length === 0 && !restoreLayout) {
      liveRef.current = vault;
      return;
    }
    let cancelled = false;
    (async () => {
      if (await restoreLayout?.(vault)) {
        if (!cancelled) liveRef.current = vault;
        return;
      }
      // Apertura sequenziale, non "fire and forget": altrimenti il tab che
      // risulta attivo è quello la cui lettura da disco finisce per ultima,
      // non necessariamente quello che l'utente aveva a fuoco quando ha
      // lasciato il vault (bug fix).
      const opened = new Set<string>();
      for (const p of paths) {
        if (cancelled) return;
        const res = await openFile(p);
        if (res !== "error" && res !== "needs-unlock") opened.add(p);
      }
      if (cancelled) return;
      // Only a tab that is back: a note gone while the app was closed, or an
      // active path that was no tab at all, would leave the editor blank.
      if (active && opened.has(active)) setActivePath(active);
      liveRef.current = vault;
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault]);

  // Store the list whenever it changes: quitting the app (Cmd+Q, shutdown)
  // never goes through saveBeforeLeave. Keyed on paths, not on tabs, so
  // typing in a note does not write to localStorage on every key.
  const inVault = vault
    ? tabs.filter((t) => insideVault(vault, t.path))
    : [];
  const pathsKey = inVault.map((t) => t.path).join("\n");
  useEffect(() => {
    // Right after a switch the previous vault's tabs can still be here: they
    // are filtered out above, and nothing is stored before the restore ends.
    if (!vault || liveRef.current !== vault) return;
    saveVaultTabs(vault, pathsKey ? pathsKey.split("\n") : [], activePath);
  }, [vault, pathsKey, activePath]);

  return { saveBeforeLeave };
}
