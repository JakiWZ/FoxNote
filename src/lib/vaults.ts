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
