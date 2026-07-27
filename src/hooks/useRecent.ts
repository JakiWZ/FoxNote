// Recently opened notes, shown at the top of the command palette.
import { useCallback } from "react";
import { useLocalStorage } from "./useLocalStorage";

const LS_KEY = "foxnote.recent";
const MAX = 12;

export function useRecent() {
  const [recent, setRecent] = useLocalStorage<string[]>(LS_KEY, []);

  const remember = useCallback(
    (path: string) =>
      setRecent((r) => [path, ...r.filter((p) => p !== path)].slice(0, MAX)),
    [setRecent]
  );

  return { recent, remember };
}
