// useVaultTabs: salva su localStorage i tab aperti per ogni vault, e li
// ripristina quando l'utente ci torna (dopo cambio vault, Cmd+R, o click su
// Home + riapertura). Solo i path vengono salvati: il contenuto si rilegge
// dal vault al ritorno, così se la nota è cambiata fuori da FoxNote non si
// vede testo vecchio.
import { useCallback, useEffect, useRef } from "react";
import type { Tab } from "./useTabs";

const PREFIX = "foxnote.tabs.";

/** Restituisce la lista di path salvati per `vault`, o [] se mai aperto. */
export function loadVaultTabs(vault: string): string[] {
  try {
    const raw = localStorage.getItem(PREFIX + vault);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((p) => typeof p === "string") : [];
  } catch {
    return [];
  }
}

export function saveVaultTabs(vault: string, paths: string[]): void {
  try {
    localStorage.setItem(PREFIX + vault, JSON.stringify(paths));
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
 *   salva i path dei tab correnti nel localStorage del vault che sta per
 *   essere lasciato.
 * - L'useEffect ripristina i tab quando `vault` diventa non-null: legge i
 *   path salvati e chiama `openFile` per ognuno.
 *
 * Il restore è one-shot per cambio vault: una volta ripristinati, i tab
 * vivono di vita loro e un nuovo salvataggio avverrà solo al prossimo leave.
 */
export function useVaultTabs(
  vault: string | null,
  tabs: Tab[],
  openFile: (path: string) => void | Promise<void>
) {
  // Traccia l'ultimo vault per cui abbiamo fatto restore, così non reidratiamo
  // i tab a ogni render.
  const lastRestoredRef = useRef<string | null>(null);

  // Salva i path dei tab del vault corrente. Va chiamato esplicitamente prima
  // di lasciare il vault (cambio via switcher, Home, chiusura app…).
  const saveBeforeLeave = useCallback(() => {
    if (!vault) return;
    saveVaultTabs(vault, tabs.map((t) => t.path));
  }, [vault, tabs]);

  // Restore: quando si entra in un vault (nuovo o di ritorno), apre i tab
  // che aveva quando l'abbiamo lasciato.
  useEffect(() => {
    if (!vault) {
      lastRestoredRef.current = null;
      return;
    }
    if (lastRestoredRef.current === vault) return;
    lastRestoredRef.current = vault;
    const saved = loadVaultTabs(vault);
    // Se non c'è nulla di salvato, non facciamo nulla: l'utente parte da
    // una sessione pulita. Se c'è, riapriamo gli stessi path.
    if (saved.length === 0) return;
    // Apertura "fire and forget": openFile gestisce already-open e errori.
    saved.forEach((p) => void openFile(p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault]);

  return { saveBeforeLeave };
}
