// Recently opened vaults, shown in the startup picker.
// A vault is just a folder: nothing is stored inside it, only its path here.

export interface RecentVault {
  path: string;
  /** Last path segment, the way Obsidian labels a vault ("Work"). */
  name: string;
  openedAt: number;
}

const LS_KEY = "foxnote.vaults";
const MAX = 12;

/** Folder name from a path, tolerating trailing slashes and Windows separators. */
export function vaultName(path: string): string {
  const parts = path.replace(/[/\\]+$/, "").split(/[/\\]/);
  return parts[parts.length - 1] || path;
}

export function loadVaults(): RecentVault[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) {
      // Before this list existed the app kept a single vault under its own key;
      // adopt it so an existing user doesn't land on an empty picker.
      const legacy = localStorage.getItem("foxnote.vault");
      // Timestamp 0: we don't know when it was last opened, and dating it "now"
      // would make it outrank vaults the user opens afterwards.
      return legacy ? [{ path: legacy, name: vaultName(legacy), openedAt: 0 }] : [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v) => v && typeof v.path === "string")
      .map((v) => ({
        path: v.path,
        name: typeof v.name === "string" && v.name ? v.name : vaultName(v.path),
        openedAt: typeof v.openedAt === "number" ? v.openedAt : 0,
      }))
      .sort((a, b) => b.openedAt - a.openedAt);
  } catch {
    return [];
  }
}

function save(list: RecentVault[]) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    /* best-effort */
  }
}

/** Move a vault to the top of the list, adding it if new. */
export function rememberVault(path: string, now = Date.now()): RecentVault[] {
  const list = loadVaults().filter((v) => v.path !== path);
  const next = [{ path, name: vaultName(path), openedAt: now }, ...list].slice(0, MAX);
  save(next);
  return next;
}

export function forgetVault(path: string): RecentVault[] {
  const next = loadVaults().filter((v) => v.path !== path);
  save(next);
  return next;
}

/** Most recently opened vault, or null when the list is empty. */
export function lastVault(): RecentVault | null {
  return loadVaults()[0] ?? null;
}

// ---- Boot: quale vault riaprire ----

/**
 * Decide se riaprire l'ultimo vault al boot (o dopo un Cmd+R che ricarica la
 * webview): solo se `autoOpen` è attivo e l'ultimo vault esiste ancora.
 * Con `autoOpen` disattivato si va sempre alla Home, anche se un vault
 * recente c'è — è una scelta esplicita dell'utente, non solo il
 * comportamento della primissima apertura dopo l'installazione.
 */
export function shouldReopenVault(
  last: RecentVault | null,
  exists: boolean,
  autoOpen: boolean
): boolean {
  return autoOpen && last !== null && exists;
}

// ---- Creazione nuovo vault ----

/** Contenuto della nota di benvenuto seedata nei vault appena creati. */
export const BENVENUTO_CONTENT =
  "# Benvenuto in FoxNote\n\nQuesta è la tua prima nota. \n\n- Scrivi `/` per inserire tabelle, liste e altro.\n- Scrivi `[[` per collegare un'altra nota.\n- Nella barra a sinistra trovi la ricerca, il grafo dei collegamenti e la lavagna.\n";

/**
 * Compone il path di un nuovo vault: padre + nome. Estratto come funzione
 * perché creaVault in App.tsx è asincrona e legata a Tauri, ma la composizione
 * del path è pura e vale la pena testarla da sola.
 *
 * Bug fix: validation now rejects the same names the backend refuses
 * (`..`, `.`, control characters, path separators) up front, so the user gets
 * a clear Italian message in the form instead of a cryptic Rust traversal
 * error after the dialog has already closed.
 */
export function composeVaultPath(parent: string, name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Il nome del vault non può essere vuoto");
  if (trimmed.includes("/") || trimmed.includes("\\")) {
    throw new Error("Il nome del vault non può contenere separatori di percorso");
  }
  if (trimmed === "." || trimmed === "..") {
    throw new Error("Il nome del vault non è valido");
  }
  // Reject anything that resolves outside the parent once joined, and control
  // characters that have no business in a folder name.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(trimmed)) {
    throw new Error("Il nome del vault contiene caratteri non validi");
  }
  return `${parent}/${trimmed}`;
}

/** Whether `path` lies in `vault`: "/a/Work Old/x.md" is not in "/a/Work". */
export function insideVault(vault: string, path: string): boolean {
  return path.startsWith(vault) && "/\\".includes(path[vault.length] ?? "-");
}

/** Where `path` is after `from` became `to` (a rename or move), or null if `from` was deleted. */
export function followedPath(path: string, from: string, to: string | null): string | null {
  if (path !== from && !path.startsWith(`${from}/`)) return path;
  return to === null ? null : to + path.slice(from.length);
}
