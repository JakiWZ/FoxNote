// Starred notes (pinned to the favourites panel) — a list of paths persisted
// to localStorage.
import { useCallback, useMemo } from "react";
import { useLocalStorage } from "./useLocalStorage";
import { insideVault } from "../lib/vaults";

const LS_KEY = "foxnote.starred";

export function useStarred(vault: string | null) {
  // One list for every vault, of absolute paths: each vault shows its own.
  const [all, setStarred] = useLocalStorage<string[]>(LS_KEY, []);
  const starred = useMemo(
    () => (vault ? all.filter((p) => insideVault(vault, p)) : []),
    [all, vault]
  );

  const toggle = useCallback(
    (path: string) =>
      setStarred((s) =>
        s.includes(path) ? s.filter((p) => p !== path) : [...s, path]
      ),
    [setStarred]
  );

  /** A rename or move (`to`) or a delete (`null`) of a file or folder. */
  const follow = useCallback(
    (from: string, to: string | null) =>
      setStarred((s) =>
        s.flatMap((p) =>
          p === from || p.startsWith(`${from}/`)
            ? to === null ? [] : [to + p.slice(from.length)]
            : [p]
        )
      ),
    [setStarred]
  );

  return { starred, toggle, follow };
}
