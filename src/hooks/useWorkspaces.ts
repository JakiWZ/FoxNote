// Workspaces: named snapshots of the currently open notes. The map of
// name → list of paths lives in localStorage.
import { useCallback } from "react";
import { useLocalStorage } from "./useLocalStorage";

const LS_KEY = "foxnote.workspaces";

export function useWorkspaces() {
  const [workspaces, setWorkspaces] = useLocalStorage<Record<string, string[]>>(
    LS_KEY,
    {}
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
