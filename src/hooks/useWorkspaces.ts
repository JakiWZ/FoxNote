// Workspaces: named snapshots of the currently open notes. The map of
// vault + name → list of paths lives in localStorage.
import { useCallback, useMemo } from "react";
import { useLocalStorage } from "./useLocalStorage";
import { insideVault } from "../lib/vaults";

const LS_KEY = "foxnote.workspaces";
// Keys are `<vault>\0<name>`: a vault path never holds a NUL.
const SEP = "\0";

export function useWorkspaces(vault: string | null) {
  const [all, setWorkspaces] = useLocalStorage<Record<string, string[]>>(
    LS_KEY,
    {}
  );
  // This vault's workspaces, by name. Keys without a vault were saved by
  // older versions: they belong to the vault that holds all their notes.
  const workspaces = useMemo(() => {
    const own: Record<string, string[]> = {};
    if (!vault) return own;
    for (const [key, paths] of Object.entries(all)) {
      if (key.startsWith(vault + SEP)) own[key.slice(vault.length + 1)] = paths;
      else if (!key.includes(SEP) && paths.every((p) => insideVault(vault, p)))
        own[key] ??= paths;
    }
    return own;
  }, [all, vault]);

  const save = useCallback(
    (name: string, paths: string[]) => {
      if (!vault) return;
      const clean = name.trim();
      setWorkspaces((w) => {
        const next = { ...w, [vault + SEP + clean]: paths };
        // The old entry of the same name is replaced, not shown next to it.
        if (next[clean]?.every((p) => insideVault(vault, p))) delete next[clean];
        return next;
      });
    },
    [vault, setWorkspaces]
  );

  const load = useCallback(
    (name: string) => workspaces[name] ?? null,
    [workspaces]
  );

  return { workspaces, save, load };
}
