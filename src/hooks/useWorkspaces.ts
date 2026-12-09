// Workspaces: named snapshots of the currently open notes. The map of
// name → list of paths lives in localStorage.
import { useCallback, useMemo } from "react";
import { useLocalStorage } from "./useLocalStorage";
import { insideVault } from "../lib/vaults";

const LS_KEY = "foxnote.workspaces";

export function useWorkspaces(vault: string | null) {
  const [all, setWorkspaces] = useLocalStorage<Record<string, string[]>>(
    LS_KEY,
    {}
  );
  // One map for every vault, of absolute paths: each vault lists its own.
  // shortcut: the same name saved in two vaults keeps only the last one; store the vault with it if that matters.
  const workspaces = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(all).filter(
          ([, paths]) => vault && paths.every((p) => insideVault(vault, p))
        )
      ),
    [all, vault]
  );

  const save = useCallback(
    (name: string, paths: string[]) =>
      setWorkspaces((w) => ({ ...w, [name.trim()]: paths })),
    [setWorkspaces]
  );

  const load = useCallback(
    (name: string) => workspaces[name] ?? null,
    [workspaces]
  );

  return { workspaces, save, load };
}
