import { useCallback, useEffect, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { slashed } from "../lib/platform";
import {
  allowVaultAssets,
  cryptoLock,
  cryptoStatus,
  dirExists,
  createFolder as apiCreateFolder,
  writeFile as apiWriteFile,
} from "../lib/api";
import {
  loadVaults,
  rememberVault,
  forgetVault,
  lastVault,
  composeVaultPath,
  BENVENUTO_CONTENT,
  shouldReopenVault,
  type RecentVault,
} from "../lib/vaults";

const LS_VAULT = "foxnote.vault";

export interface VaultSessionDeps {
  autoOpenLastVault: boolean;
  /**
   * Writes pending edits (board and notes) when the user leaves the vault: the
   * autosave may not have run yet. Returns how many notes are still unsaved.
   */
  saveAll: () => Promise<number>;
  askConfirm: (message: string) => Promise<boolean>;
  /** Persists the tabs of the vault being left. */
  onLeave: () => void;
  onNeedsUnlock: (needed: boolean) => void;
}

/** Which vault is open, and every way to open, create, switch or leave one. */
export function useVaultSession(deps: VaultSessionDeps) {
  // The callbacks come from hooks that need `vault` themselves, so they are
  // read through a ref instead of being captured.
  const depsRef = useRef(deps);
  depsRef.current = deps;

  const [vault, setVault] = useState<string | null>(null);
  const [vaults, setVaults] = useState<RecentVault[]>(() => loadVaults());
  const [missingVault, setMissingVault] = useState<string | null>(null);
  const [bootstrapped, setBootstrapped] = useState(false);

  const switchToVault = useCallback((path: string) => {
    // Persist the tabs of the vault we are leaving, so returning later
    // (via switcher, Home → reopen, or app restart) brings them back.
    depsRef.current.onLeave();
    void allowVaultAssets(path).catch(() => {});
    localStorage.setItem(LS_VAULT, path);
    setVaults(rememberVault(path));
    setMissingVault(null);
    setVault(path);
    void cryptoLock().catch(() => {});
    depsRef.current.onNeedsUnlock(false);
    void cryptoStatus(path)
      .then((s) => depsRef.current.onNeedsUnlock(s.has_keyfile && !s.unlocked))
      .catch(() => {});
  }, []);

  const openVault = useCallback(async () => {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Apri cartella come vault",
    });
    if (typeof selected === "string") switchToVault(slashed(selected));
  }, [switchToVault]);

  const pickVault = useCallback(
    async (path: string) => {
      if (await dirExists(path)) switchToVault(path);
      else setMissingVault(path);
    },
    [switchToVault]
  );

  // Tauri's dialog ha solo un picker di cartella esistente, non un "crea
  // nuova cartella": la vista "Crea vault locale" in Welcome usa questi due
  // passi separati (Sfoglia → posizione, poi nome + Crea) invece del
  // prompt nativo che c'era prima.
  const browseVaultLocation = async (): Promise<string | null> => {
    const dir = await open({
      directory: true,
      multiple: false,
      title: "Scegli la posizione del nuovo vault",
    });
    return typeof dir === "string" ? slashed(dir) : null;
  };

  // Ritorna un messaggio di errore (o null se ok): la schermata di
  // benvenuto non ha il toast montato (App.tsx la renderizza da sola,
  // senza AppModals, finché non c'è un vault aperto), quindi l'errore va
  // mostrato inline nel form invece che con `notify`.
  const createVaultAt = async (parentDir: string, name: string): Promise<string | null> => {
    let path: string;
    try {
      path = composeVaultPath(parentDir, name);
    } catch (e) {
      return `Nome non valido: ${String(e)}`;
    }
    try {
      // Non il `createFolder` scoped sul vault corrente (qui non c'è ancora
      // nessun vault aperto, quindi il suo `root` sarebbe "" e il controllo
      // "resta dentro il vault" nel backend fallirebbe sempre con ENOENT
      // provando a canonicalizzare una stringa vuota). `parentDir` invece
      // esiste già per davvero (scelto con "Sfoglia"), quindi va bene come
      // root per il controllo.
      // A folder already there may hold notes, and a Benvenuto.md of its own.
      if (await dirExists(path)) {
        return "Esiste già una cartella con questo nome: per usarla scegli «Apri cartella come vault».";
      }
      await apiCreateFolder(parentDir, path);
      await apiWriteFile(path, `${path}/Benvenuto.md`, BENVENUTO_CONTENT);
      switchToVault(path);
      return null;
    } catch (e) {
      return `Errore nella creazione del vault: ${String(e)}`;
    }
  };

  const forget = (path: string) => setVaults(forgetVault(path));

  // On launch: reopen the last vault if `autoOpenLastVault` is on and its
  // folder still exists. This runs after every webview reload (Cmd+R) too:
  // the in-memory React state is wiped, but the last vault path is in
  // localStorage. With the setting off, every launch (and reload) goes to
  // the welcome screen instead — that's the point of the toggle.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const last = lastVault();
      if (shouldReopenVault(last, await dirExists(last?.path ?? ""), depsRef.current.autoOpenLastVault)) {
        if (!cancelled) switchToVault(last!.path);
      }
      if (!cancelled) setBootstrapped(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [switchToVault]);

  const unsavedWarning = (dirty: number) =>
    `Hai ${dirty} ${dirty === 1 ? "nota non salvata" : "note non salvate"}`;

  const goHome = useCallback(async () => {
    const dirty = await depsRef.current.saveAll();
    if (dirty > 0) {
      const ok = await depsRef.current.askConfirm(
        `${unsavedWarning(dirty)}. ` +
          `Tornare al menu comunque? Le modifiche restano in FoxNote finché non riapri il vault.`
      );
      if (!ok) return;
    }
    depsRef.current.onLeave();
    setVault(null);
  }, []);

  /** VaultSwitcher: changes vault, asking first if notes are unsaved. */
  const switchVault = useCallback(
    async (path: string) => {
      if (path === vault) return;
      const dirty = await depsRef.current.saveAll();
      if (dirty > 0) {
        const ok = await depsRef.current.askConfirm(
          `${unsavedWarning(dirty)} nel vault corrente. Cambiarlo comunque?`
        );
        if (!ok) return;
      }
      switchToVault(path);
    },
    [vault, switchToVault]
  );

  return {
    vault,
    vaults,
    missingVault,
    bootstrapped,
    openVault,
    pickVault,
    browseVaultLocation,
    createVaultAt,
    forget,
    goHome,
    switchVault,
  };
}
