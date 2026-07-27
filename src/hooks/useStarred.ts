// Starred notes (pinned to the favourites panel) — a list of paths persisted
// to localStorage.
import { useCallback } from "react";
import { useLocalStorage } from "./useLocalStorage";

const LS_KEY = "foxnote.starred";

export function useStarred() {
  const [starred, setStarred] = useLocalStorage<string[]>(LS_KEY, []);

  const toggle = useCallback(
    (path: string) =>
      setStarred((s) =>
        s.includes(path) ? s.filter((p) => p !== path) : [...s, path]
      ),
    [setStarred]
  );

  const remove = useCallback(
    (path: string) => setStarred((s) => s.filter((p) => p !== path)),
    [setStarred]
  );

  return { starred, toggle, remove };
}
