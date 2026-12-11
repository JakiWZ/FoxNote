// Recently opened notes, shown at the top of the command palette.
import { useCallback } from "react";
import { useLocalStorage } from "./useLocalStorage";
import { followedPath } from "../lib/vaults";

const LS_KEY = "foxnote.recent";
const MAX = 12;

export function useRecent() {
  const [recent, setRecent] = useLocalStorage<string[]>(LS_KEY, []);

  const remember = useCallback(
    (path: string) =>
      setRecent((r) => [path, ...r.filter((p) => p !== path)].slice(0, MAX)),
    [setRecent]
  );

  /** A rename or move (`to`) or a delete (`null`) of a file or folder. */
  const follow = useCallback(
    (from: string, to: string | null) =>
      setRecent((r) => r.flatMap((p) => followedPath(p, from, to) ?? [])),
    [setRecent]
  );

  return { recent, remember, follow };
}
