// Note name -> paths, for [[wikilink]] and embed resolution.
import { useCallback, useMemo } from "react";

/**
 * Lower-case note name -> every path with that name. An array, not one path:
 * two notes in different folders can share a name, and collapsing them made
 * one of them unreachable by [[link]] (whichever the walk saw last won).
 */
export function buildNoteIndex(mdFiles: [string, string][]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const [name, path] of mdFiles) {
    const key = name.toLowerCase();
    const arr = m.get(key);
    if (arr) arr.push(path);
    else m.set(key, [path]);
  }
  return m;
}

/**
 * The path a [[link]] to `name` opens from `fromPath`. Among notes sharing the
 * name: the one in the linking note's folder, then the shallowest, then
 * alphabetical — deterministic instead of arbitrary.
 */
export function resolveNote(
  index: Map<string, string[]>,
  name: string,
  fromPath: string | null
): string | undefined {
  const candidates = index.get(name.toLowerCase().replace(/\.md$/, ""));
  if (!candidates || candidates.length === 0) return undefined;
  if (candidates.length === 1) return candidates[0];
  const dirOf = (p: string) => p.slice(0, p.lastIndexOf("/"));
  if (fromPath) {
    const sameDir = candidates.find((c) => dirOf(c) === dirOf(fromPath));
    if (sameDir) return sameDir;
  }
  // By character code, like `link_target` in the backend: not by locale.
  const key = (p: string) => p.toLowerCase();
  return [...candidates].sort((a, b) => {
    const depthDiff = a.split("/").length - b.split("/").length;
    return depthDiff !== 0 ? depthDiff : key(a) < key(b) ? -1 : 1;
  })[0];
}

export function useNoteIndex(mdFiles: [string, string][]) {
  const noteIndex = useMemo(() => buildNoteIndex(mdFiles), [mdFiles]);
  const knownNotes = useMemo(() => new Set(noteIndex.keys()), [noteIndex]);
  const resolveNotePath = useCallback(
    (name: string, fromPath: string | null) => resolveNote(noteIndex, name, fromPath),
    [noteIndex]
  );
  return { knownNotes, resolveNotePath };
}
